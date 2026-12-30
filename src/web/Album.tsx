// Album theo ref/solsongs-v1.8.html: ten album, danh tang, dong phu, anh bia polaroid, kieu sang/dem,
// danh sach bai, phong nghe (video lyric 9:16 ve tren canvas), xuat video lyric, link album /a/<code>.
// AlbumPublic la trang nguoi nhan mo tu link album: chi xem va nghe.
import {ReportLink} from './ReportSheet';
import {useAccount} from './account';
import {useCallback, useEffect, useRef, useState} from 'react';
import type {AlbumInput, AlbumTheme, LyricTiming} from '../shared/album';
import {PRICES, takeLyrics, type LyricSection, type OrderView} from '../shared/catalog';
import {buyDownload, createAlbum, getAlbum, getOrder, getTiming, MOCK, updateAlbum} from './api';
import {loadImage, paint, recorderMime, type Frame} from './lyricVideo';
import {canExportMp4, exportMp4, sliceAudio} from './videoExport';
import {BEDS, instrumental} from './homeBed';
import {StudioShell, WaveMark} from './StudioShell';
import {LegalStrip} from './Solyc';
import {Icon, IconBtn, mediaSession, PlayBtn, RepeatBtn, Seek, shareLink} from './PlayerControls';

const PREVIEW_SEC = 40;
const ALBUM_KEY = 'solsongs_album';
const SAVE_DELAY_MS = 1500;

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim();

export type AlbumTrack = {
  orderId: string;
  title: string;
  recipient: string;
  audioUrl: string;
  previewUrl?: string | null;
  shareCode?: string | null;
  take: string;
  lyrics: LyricSection[];
  unlocked: boolean;
  dlPaid: boolean;
  coverUrl?: string | null;
  /** Bai mau khi trinh duyet chua co bai nao (nhac nen tao tren trinh duyet, khong luu vao album). */
  sample?: true;
};

// Bai mau nhu ban thiet ke: 4 cau loi tren nhac nen ballad
const SAMPLE_LY = ['Ngày mưa, mẹ đạp xe đưa con đến lớp', 'Hai chiếc áo mưa hong bên cửa sổ', 'Con lớn rồi, vẫn nhớ bàn tay ấm', 'Bình yên là lúc con được ôm mẹ'];
const SAMPLE: AlbumTrack = {orderId: 'sample', title: 'Ngày mưa của mẹ', recipient: 'Mẹ', audioUrl: '', take: '', lyrics: [], unlocked: true, dlPaid: true, sample: true};
let sampleBuf: Promise<AudioBuffer> | null = null;

/** Chia deu cau loi tren nhac nen (giong timeLines cua ban thiet ke). */
function sampleLines(D: number) {
  const pad = Math.min(3, D * 0.06);
  const end = D - Math.min(3, D * 0.05);
  const wt = SAMPLE_LY.map(l => Math.max(5, Math.min(14, l.split(/\s+/).length)));
  const tot = wt.reduce((a, b) => a + b, 0);
  let acc = 0;
  return SAMPLE_LY.map((text, i) => {
    const start = pad + (acc / tot) * (end - pad);
    acc += wt[i];
    const stop = pad + (acc / tot) * (end - pad) - 0.25;
    const ws = text.split(/\s+/);
    const step = (stop - start) / ws.length;
    return {section: 'Mẫu', text, start, end: stop, words: ws.map((w, j) => ({w, start: start + j * step, end: start + (j + 1) * step}))};
  });
}

type Meta = {title: string; forName: string; sub: string; theme: AlbumTheme; cover: HTMLImageElement | null};

// ── Phat va ve video lyric ──────────────────────────────────────────────────
/** `finish(true)` khi bai het tu nhien, `finish(false)` khi bi dung. */
type Playing = {src: AudioBufferSourceNode; raf: number; finish: (ended: boolean) => void};

/** Giai ma file nhac (cache theo url) va lay moc loi cua doan se phat. */
// Doan nghe thu do may chu cat san: start/total = vi tri doan trong bai va do dai ca bai (giay)
const buffers = new Map<string, Promise<{buf: AudioBuffer; start: number; total: number | null}>>();
async function prepare(ac: AudioContext, t: AlbumTrack) {
  if (t.sample) {
    sampleBuf ??= instrumental(BEDS.ballad, t.title, 4 * 5.2 + 4);
    const buf = await sampleBuf;
    return {buf, rs: 0, D: buf.duration, lines: sampleLines(buf.duration)};
  }
  const playbackUrl = t.unlocked ? t.audioUrl : t.previewUrl;
  if (!playbackUrl) throw new Error('Bản nghe thử chưa sẵn sàng.');
  if (!buffers.has(playbackUrl)) {
    buffers.set(
      playbackUrl,
      fetch(playbackUrl)
        .then(async r => {
          if (!r.ok) throw new Error(`Không tải được bài “${t.title}”`);
          const start = Number(r.headers.get('X-Preview-Start')) || 0;
          const total = Number(r.headers.get('X-Preview-Total')) || null;
          return {buf: await ac.decodeAudioData(await r.arrayBuffer()), start, total};
        }),
    );
  }
  const {buf, start, total} = await buffers.get(playbackUrl)!;
  // Bai chua mo khoa: file la doan nghe thu 40 giay, phat ca file; loi lay theo vi tri doan trong bai
  const off = t.unlocked ? 0 : start;
  const D = t.unlocked ? buf.duration : Math.min(PREVIEW_SEC, buf.duration);
  const timing: LyricTiming = await getTiming(t.orderId, t.take, t.unlocked ? buf.duration : total ?? buf.duration, t.lyrics, t.shareCode ?? undefined).catch(() => ({measured: false, lines: []}));
  const lines = timing.lines
    .filter(l => l.start >= off - 0.2 && l.start < off + D - 0.5)
    .map(l => ({...l, start: l.start - off, end: l.end - off, words: l.words.map(w => ({...w, start: w.start - off, end: w.end - off}))}));
  return {buf, rs: 0, D, lines};
}

function useLyricPlayer(canvas: React.RefObject<HTMLCanvasElement | null>, meta: Meta, hint: string) {
  const ac = useRef<AudioContext | null>(null);
  const playing = useRef<Playing | null>(null);
  // Luot phat: tang moi lan phat/dung. Bai dang tai ma luot da doi (bam bai khac, bam dung) thi bo, khong phat chen.
  const turn = useRef(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const metaRef = useRef(meta);
  metaRef.current = meta;

  const frame = (lines: Frame['lines'], dur: number, levels: Uint8Array | null): Frame => ({
    ...metaRef.current,
    lines,
    dur,
    levels,
    hint,
  });

  const still = useCallback(() => {
    const c = canvas.current?.getContext('2d', {alpha: false});
    if (c) paint(c, 0, frame(null, 0, null));
  }, [canvas, hint]);

  const stop = useCallback(() => {
    turn.current++;
    const p = playing.current;
    if (p) {
      cancelAnimationFrame(p.raf);
      p.src.onended = null;
      try {
        p.src.stop();
      } catch {
        /* da dung */
      }
      p.finish(false);
    }
    playing.current = null;
    setIsPlaying(false);
  }, []);

  /** Phat 1 bai tu giay `from`; `dest` la dau ra ghi video (xuat file). Tra ve true neu bai het tu nhien, false neu bi dung. */
  const play = useCallback(
    async (t: AlbumTrack, dest?: MediaStreamAudioDestinationNode, onTick?: (sec: number, total: number) => void, from = 0) => {
      stop();
      const my = turn.current;
      // Hien nut dung ngay tu luc tai bai, de bam dung khi dang tai khong bi hieu la bam phat lan nua
      setIsPlaying(true);
      ac.current ??= new AudioContext();
      const ctx = ac.current;
      let P: Awaited<ReturnType<typeof prepare>>;
      try {
        await ctx.resume();
        P = await prepare(ctx, t);
      } catch (e) {
        if (my === turn.current) setIsPlaying(false);
        throw e;
      }
      if (my !== turn.current) return false;
      const an = ctx.createAnalyser();
      an.fftSize = 64;
      const lv = new Uint8Array(an.frequencyBinCount);
      const src = ctx.createBufferSource();
      src.buffer = P.buf;
      src.connect(an);
      an.connect(dest ?? ctx.destination);
      const off = Math.max(0, Math.min(from, P.D - 0.25));
      const t0 = ctx.currentTime + 0.05;
      src.start(t0, P.rs + off, P.D - off);
      let finish: (ended: boolean) => void = () => undefined;
      const ended = new Promise<boolean>(ok => {
        finish = ok;
      });
      const p: Playing = {src, raf: 0, finish};
      playing.current = p;
      const c = canvas.current!.getContext('2d', {alpha: false})!;
      const loop = () => {
        an.getByteFrequencyData(lv);
        const now = off + Math.max(0, ctx.currentTime - t0);
        paint(c, now, frame(P.lines, P.D, lv));
        onTick?.(now, P.D);
        p.raf = requestAnimationFrame(loop);
      };
      loop();
      src.onended = () => {
        if (playing.current === p) {
          cancelAnimationFrame(p.raf);
          playing.current = null;
          setIsPlaying(false);
        }
        finish(true);
      };
      return ended;
    },
    [canvas, stop, hint],
  );

  useEffect(() => () => stop(), [stop]);
  const ctx = () => (ac.current ??= new AudioContext());
  /** Xuat file: giai ma bai va dung khung tai giay bat ky, khong can phat. */
  const prep = (t: AlbumTrack) => prepare(ctx(), t);
  return {play, stop, still, isPlaying, ctx, prep, frame};
}

// ── Album cua khach ─────────────────────────────────────────────────────────
type Saved = {code: string; token: string};

const readSaved = (): Saved | null => {
  try {
    return JSON.parse(localStorage.getItem(ALBUM_KEY) ?? 'null');
  } catch {
    return null;
  }
};

/** Ban gui di cua bai: ban khach chon sau cung o man ket qua (ca ban acoustic), mac dinh ban chon khi mo khoa. */
const sentOf = (o: OrderView) => {
  if (o.pick === 'acoustic' && o.acoustic?.take) return {audioUrl: o.acoustic.take.audioUrl, previewUrl: o.acoustic.take.previewUrl, take: 'acoustic'};
  const n = Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1);
  return {audioUrl: o.takes[n].audioUrl, previewUrl: o.takes[n].previewUrl, take: String(n)};
};

const trackOf = (o: OrderView): AlbumTrack | null =>
  o.status !== 'ready' || !o.takes.length
    ? null
    : {
        orderId: o.id,
        title: o.title ?? `Bài hát cho ${o.recipient}`,
        recipient: o.recipient,
        ...sentOf(o),
        shareCode: o.shareCode,
        lyrics: takeLyrics(o, sentOf(o).take) ?? [],
        unlocked: o.unlocked,
        dlPaid: o.dlPaid,
      };

function trackState(t: AlbumTrack) {
  if (t.sample) return {ok: true, label: 'Bài mẫu', need: null};
  if (!t.unlocked) return {ok: false, label: 'Nghe thử 40s', need: 'unlock' as const};
  if (!t.dlPaid) return {ok: false, label: 'Chỉ link chia sẻ', need: 'dl' as const};
  return {ok: true, label: 'Đã mở tải về', need: null};
}

export function AlbumStudio({orderIds, onHome, onSong, onNewSong, onBuyDownload, paymentPaused}: {
  /** Cac bai da tao tren trinh duyet nay, moi nhat truoc. */
  orderIds: string[];
  onHome: () => void;
  onSong: () => void;
  onNewSong: () => void;
  /** Mua goi tai ve cho 1 bai (chuyen sang cong thanh toan). */
  onBuyDownload: (orderId: string, chosen: number) => Promise<void>;
  /** Dang tam dung thanh toan: onBuyDownload chi mo cua so bao. */
  paymentPaused: boolean;
}) {
  const {user} = useAccount();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [title, setTitle] = useState('');
  const [forName, setForName] = useState('');
  const [sub, setSub] = useState('');
  const [theme, setTheme] = useState<AlbumTheme>('light');
  const [cover, setCover] = useState<HTMLImageElement | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverNote, setCoverNote] = useState('Ảnh được đặt trong khung polaroid ở mọi bài của album.');
  const [off, setOff] = useState<Record<string, boolean>>({});
  // Thu tu bai khach keo tha (ma don); bai chua co trong danh sach xep cuoi theo thu tu moi nhat
  const [order, setOrder] = useState<string[]>([]);
  // Dang keo: vi tri bai dang keo va cho se tha (chen truoc vi tri `to`)
  const [drag, setDrag] = useState<{from: number; to: number} | null>(null);
  // Bai dang phat o phong nghe (to dam ben trai) va yeu cau phat khi bam vao bai
  const [curId, setCurId] = useState<string | null>(null);
  const [req, setReq] = useState<{orderId: string; n: number} | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  // Bai dang dung video (tien do %) va file da dung xong (bam lai de tai lai)
  const [exp, setExp] = useState<{id: string; pct: number} | null>(null);
  const [files, setFiles] = useState<Record<string, {url: string; name: string}>>({});
  const [saved, setSaved] = useState<Saved | null>(readSaved);
  const [copied, setCopied] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  const rank = (id: string) => {
    const k = order.indexOf(id);
    return k < 0 ? Number.MAX_SAFE_INTEGER : k;
  };
  const real = orders
    .map(trackOf)
    .filter((t): t is AlbumTrack => !!t)
    .sort((a, b) => rank(a.orderId) - rank(b.orderId));
  const tracks = real.length ? real : [SAMPLE];
  const selected = tracks.filter(t => !off[t.orderId]);
  // Phong nghe: dung nhu link album gui di (cac bai dang chon, chua co bai that thi bai mau)
  const preview = selected.length ? selected : tracks.slice(0, 1);
  const T = tracks.find(t => t.orderId === curId) ?? preview[0];
  const meta: Meta = {title: title || T?.title || '', forName: forName || T?.recipient || '', sub, theme, cover};
  const hint = cover ? 'Bấm ▶ để nghe album' : 'Tải ảnh bìa lên để xem album';
  const player = useLyricPlayer(canvas, meta, hint);

  // Tai cac bai cua trinh duyet nay
  useEffect(() => {
    let stop = false;
    Promise.all(orderIds.map(id => getOrder(id).catch(() => null))).then(list => {
      if (stop) return;
      const ok = list.filter((o): o is OrderView => !!o && o.status === 'ready');
      setOrders(ok);
      const first = ok[0];
      if (first) {
        setForName(v => v || first.recipient);
        setSub(v => v || first.occasion);
      }
    });
    return () => {
      stop = true;
    };
  }, [orderIds.join(',')]);

  // Album da luu: doc lai ten, dong phu, anh bia
  useEffect(() => {
    if (!saved || MOCK) return;
    getAlbum(saved.code)
      .then(async a => {
        setTitle(a.title);
        if (a.forName) setForName(a.forName);
        if (a.sub) setSub(a.sub);
        setTheme(a.theme);
        if (a.coverUrl) setCover(await loadImage(a.coverUrl));
        const inAlbum = new Set(a.tracks.map(t => t.orderId));
        if (a.tracks.length) setOrder(a.tracks.map(t => t.orderId));
        if (a.tracks.length) setOff(Object.fromEntries(orderIds.map(id => [id, !inAlbum.has(id)])));
      })
      .catch(() => undefined);
  }, []);

  // Luu album (tao lan dau, sau do cap nhat) khi da co anh bia
  const input: AlbumInput = {title, forName, sub, theme, orderIds: selected.filter(t => !t.sample).map(t => t.orderId)};
  const inputKey = JSON.stringify(input);
  // Luu ngay khi co bai that (link album hien luon), hoac khi co anh bia
  useEffect(() => {
    if (!cover && !real.length) return;
    const id = window.setTimeout(async () => {
      try {
        if (saved) {
          await updateAlbum(saved.code, saved.token, input, coverFile);
        } else {
          if (!MOCK && !user) {
            setStatus('Đăng nhập để lưu album và lấy link.');
            return;
          }
          const s = await createAlbum(input, coverFile);
          setSaved(s);
          try {
            localStorage.setItem(ALBUM_KEY, JSON.stringify(s));
          } catch {
            /* trinh duyet chan luu */
          }
        }
        setCoverFile(null);
      } catch (e) {
        setStatus(`Chưa lưu được album: ${e instanceof Error ? e.message : String(e)}`);
      }
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [inputKey, cover, coverFile, real.length]);

  const pickCover = async (f: File | undefined) => {
    if (!f) return;
    try {
      setCover(await loadImage(URL.createObjectURL(f)));
      setCoverFile(f);
      setCoverNote(f.name);
    } catch {
      setCoverNote('Không đọc được ảnh, thử JPG hoặc PNG.');
    }
  };

  /** Tha bai: dua bai `from` vao truoc vi tri `to`. */
  const dropTrack = (from: number, to: number) => {
    if (to === from || to === from + 1) return;
    const ids = tracks.map(t => t.orderId);
    const [moved] = ids.splice(from, 1);
    ids.splice(to > from ? to - 1 : to, 0, moved);
    setOrder(ids);
  };
  const dragOver = (y: number, list: HTMLElement) => {
    const rows = [...list.querySelectorAll<HTMLElement>('.trk')];
    for (const [i, r] of rows.entries()) {
      const b = r.getBoundingClientRect();
      if (y >= b.top && y <= b.bottom) return y < b.top + b.height / 2 ? i : i + 1;
    }
    return null;
  };

  const saveFile = (f: {url: string; name: string}) => {
    const a = document.createElement('a');
    a.href = f.url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  /** Nut tai o tung bai: da dung thi tai lai, chua mua goi tai thi mua, con lai dung video roi tu tai ve. */
  const exportTrack = async (T: AlbumTrack) => {
    if (busy) return;
    const st = trackState(T);
    if (files[T.orderId]) return saveFile(files[T.orderId]);
    if (st.need === 'unlock') {
      setStatus('Bài này mới có bản nghe thử. Mở khoá bài hát ở trang Bài hát trước.');
      return;
    }
    if (st.need === 'dl') {
      if (paymentPaused) return void onBuyDownload(T.orderId, 0);
      setBusy(true);
      try {
        if (!MOCK) {
          setStatus('Đang mở cổng thanh toán VNPAY…');
          await onBuyDownload(T.orderId, orders.find(o => o.id === T.orderId)?.chosen ?? 0);
          return;
        }
        const o = await buyDownload(T.orderId);
        setOrders(list => list.map(x => (x.id === o.id ? o : x)));
        setStatus(`✓ Đã mở khoá tải về cho “${T.title}” (${vnd(PRICES.download)}, giả lập). Bấm ⬇ Video để tải.`);
      } catch (e) {
        setStatus(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!cover) {
      setStatus('Hãy tải ảnh bìa lên trước khi tải video.');
      return;
    }
    setBusy(true);
    setExp({id: T.orderId, pct: 0});
    setStatus(`Đang dựng video “${T.title}”…`);
    const cv = canvas.current!;
    cv.width = 720;
    cv.height = 1280;
    // Khung video dung thong tin album, ten bai lay theo bai dang xuat
    const m: Meta = {...meta, title: title || T.title, forName: forName || T.recipient};
    let rec: MediaRecorder | null = null;
    let stream: MediaStream | null = null;
    try {
      // Cach chinh: dung tung khung va dong goi MP4 tua duoc (Chrome, Edge, Safari moi)
      const P = await player.prep(T);
      const clip = sliceAudio(P.buf, P.rs, P.D);
      let file: {url: string; name: string} | null = null;
      if (await canExportMp4(cv.width, cv.height, clip.sampleRate, clip.numberOfChannels)) {
        const c = cv.getContext('2d', {alpha: false})!;
        const blob = await exportMp4({
          canvas: cv,
          audio: clip,
          draw: (t, lv) => paint(c, t, {...m, lines: P.lines, dur: P.D, levels: lv, hint: ''}),
          onProgress: (sec, total) => setExp({id: T.orderId, pct: Math.round((sec / total) * 100)}),
        });
        if (blob) file = {url: URL.createObjectURL(blob), name: `${fileName(T.title)} - solsong.ai.mp4`};
      } else {
        // Du phong (vd Firefox chua ma hoa duoc AAC): ghi theo thoi gian that nhu truoc
        const mime = recorderMime();
        if (!mime) {
          setStatus('Trình duyệt chưa hỗ trợ xuất video, hãy dùng Chrome hoặc Safari mới.');
          return;
        }
        const ctx = player.ctx();
        const dest = ctx.createMediaStreamDestination();
        stream = cv.captureStream(30);
        dest.stream.getAudioTracks().forEach(x => stream!.addTrack(x));
        rec = new MediaRecorder(stream, {mimeType: mime, videoBitsPerSecond: 6e6});
        const chunks: Blob[] = [];
        const done = new Promise<Blob>(ok => {
          rec!.ondataavailable = e => e.data.size && chunks.push(e.data);
          rec!.onstop = () => ok(new Blob(chunks, {type: mime.split(';')[0]}));
        });
        rec.start(250);
        await player.play(T, dest, (sec, total) => setExp({id: T.orderId, pct: Math.round((sec / total) * 100)}));
        rec.stop();
        const blob = await done;
        file = {url: URL.createObjectURL(blob), name: `${fileName(T.title)} - solsong.ai.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`};
      }
      if (!file) return;
      setFiles(f => ({...f, [T.orderId]: file!}));
      saveFile(file);
      setStatus(`✓ Đã tải video “${T.title}”. Bấm ✓ Đã tải để tải lại.`);
    } catch (e) {
      setStatus(`Không xuất được video: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (rec?.state === 'recording') rec.stop();
      stream?.getVideoTracks().forEach(x => x.stop());
      setExp(null);
      setBusy(false);
    }
  };

  const shareUrl = saved ? `${location.origin}/a/${saved.code}${MOCK ? '?mock=1' : ''}` : '';
  const copy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      (document.getElementById('alShare') as HTMLInputElement | null)?.select();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const dlButton = (t: AlbumTrack) => {
    const s = trackState(t);
    if (s.need === 'unlock') return <span className="st2">{s.label}</span>;
    if (exp?.id === t.orderId)
      return (
        <button type="button" className="vdl busy" disabled>
          <i style={{width: `${exp.pct}%`}} />
          <span>Đang dựng {exp.pct}%</span>
        </button>
      );
    const has = !!files[t.orderId];
    const label = has ? '✓ Đã tải' : s.need === 'dl' ? `Mở khoá tải · ${vnd(PRICES.download)}` : '⬇ Video';
    return (
      <button
        type="button"
        className={['vdl', has && 'done', s.need === 'dl' && 'pay'].filter(Boolean).join(' ')}
        title={has ? 'Tải lại video' : s.need === 'dl' ? 'Mở khoá tải về cho bài này' : 'Dựng và tải video 9:16 (MP4)'}
        disabled={busy}
        onClick={e => {
          e.preventDefault();
          e.stopPropagation();
          void exportTrack(t);
        }}>
        {label}
      </button>
    );
  };

  return (
    <StudioShell onHome={onHome} tab="album" onSong={onSong} wide>
      <section className="step on" data-step="album">
        <div className="mv-intro">
          <div>
            <p className="eyebrow">ALBUM</p>
            <h1>Một bìa ảnh,<br /><em>cả một tuyển tập yêu thương.</em></h1>
          </div>
        </div>
        <div className="bench">
          <section className="card" aria-labelledby="alInTitle">
            <div className="card-head"><div><p className="lab">THÔNG TIN ALBUM</p><h2 id="alInTitle">Album của bạn</h2></div></div>
            <div className="f">
              <label htmlFor="alTitle">Tên album</label>
              <input id="alTitle" maxLength={60} placeholder="Bình Yên Trong Tôi" value={title} onChange={e => setTitle(e.target.value)} />
            </div>
            <div className="duo">
              <div className="f">
                <label htmlFor="alFor">Dành tặng</label>
                <input id="alFor" maxLength={40} placeholder="Mẹ Thu" value={forName} onChange={e => setForName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="alSub">Dòng phụ <small>chủ đề, dịp</small></label>
                <input id="alSub" maxLength={40} placeholder="Động viên" value={sub} onChange={e => setSub(e.target.value)} />
              </div>
            </div>
            <div className="f">
              <label>Ảnh bìa <small>bắt buộc · ảnh đẹp nhất của người ấy</small></label>
              <div className="covup">
                <input type="file" id="alCover" accept="image/jpeg,image/png,image/webp" aria-label="Tải ảnh bìa" onChange={e => void pickCover(e.target.files?.[0])} />
                <div className="covprev">{cover ? <img src={cover.src} alt="Ảnh bìa" /> : <span>+ Tải ảnh bìa lên</span>}</div>
                <p className="note">{coverNote}</p>
              </div>
            </div>
            <div className="f">
              <label htmlFor="alTheme">Kiểu trình bày</label>
              <select id="alTheme" value={theme} onChange={e => setTheme(e.target.value as AlbumTheme)}>
                <option value="light">Polaroid sáng</option>
                <option value="dark">Polaroid đêm</option>
              </select>
            </div>
            <div className="f">
              <label>Bài trong album <small>{selected.length} bài</small></label>
              <div className="tracks">
                {tracks.map((t, i) => {
                  const canDrag = tracks.length > 1 && !busy;
                  const cls = ['trk', 'has-grip', t.orderId === curId && 'cur', drag?.from === i && 'drag', drag && drag.to === i && 'over-top', drag && drag.to === i + 1 && i === tracks.length - 1 && 'over-bot']
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <label
                      key={t.orderId}
                      className={cls}
                      onClick={e => {
                        const el = e.target as HTMLElement;
                        if (el.closest('.grip') || el.closest('.vdl')) {
                          e.preventDefault();
                          return;
                        }
                        if (el.tagName === 'INPUT') return;
                        e.preventDefault();
                        // Bai dang chon trong album: phat o phong nghe ben phai
                        if (!off[t.orderId]) setReq(r => ({orderId: t.orderId, n: (r?.n ?? 0) + 1}));
                      }}>
                      <span
                        className="grip"
                        title="Kéo để đổi thứ tự"
                        aria-hidden="true"
                        style={canDrag ? undefined : {visibility: 'hidden'}}
                        onPointerDown={e => {
                          if (!canDrag) return;
                          e.preventDefault();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          setDrag({from: i, to: i});
                        }}
                        onPointerMove={e => {
                          if (!drag) return;
                          const to = dragOver(e.clientY, e.currentTarget.closest('.tracks') as HTMLElement);
                          if (to !== null && to !== drag.to) setDrag({...drag, to});
                        }}
                        onPointerUp={() => {
                          if (drag) dropTrack(drag.from, drag.to);
                          setDrag(null);
                        }}
                        onPointerCancel={() => setDrag(null)}>
                        ⋮⋮
                      </span>
                      <input type="checkbox" checked={!off[t.orderId]} onChange={e => setOff(o => ({...o, [t.orderId]: !e.target.checked}))} />
                      <span className="no">{String(i + 1).padStart(2, '0')}</span>
                      <div><b>{t.title}</b><small>{t.sample ? 'Bài mẫu · nhạc nền' : t.recipient ? `Tặng ${t.recipient}` : 'Lời của bạn'}</small></div>
                      {t.sample ? <span className="st2 ok">Bài mẫu</span> : dlButton(t)}
                    </label>
                  );
                })}
                {tracks.length > 1 && <p className="note" style={{margin: '2px 0 0'}}>Kéo ⋮⋮ để đổi thứ tự bài. Album phát và lưu theo thứ tự này.</p>}
                {!real.length && (
                  <p className="note" style={{margin: '4px 0 0'}}>
                    Chưa có bài hát nào — <button className="linkish" style={{fontSize: 12}} onClick={onNewSong}>tạo bài hát</button> để thêm vào album.
                  </p>
                )}
              </div>
            </div>
            <p className="note">Bấm <b>⬇ Video</b> ở từng bài để tải video 9:16 (MP4) về máy: ảnh bìa trong khung polaroid, sóng âm chạy theo nhạc.</p>
            <div className="mstatus light" aria-live="polite">{status}</div>
            {/* Canvas an de dung video khi tai ve */}
            <canvas ref={canvas} width={720} height={1280} hidden />
          </section>

          <section className="monitor" aria-labelledby="alOutTitle">
            <div className="card-head">
              <div><p className="lab">PHÒNG NGHE · XEM TRƯỚC LINK ALBUM</p><h2 id="alOutTitle">{title || '—'}</h2></div>
              <span className="ratio">9:16</span>
            </div>
            <div className="al-preview">
              <AlbumPlayer meta={meta} tracks={preview} hint={hint} request={req} onCur={setCurId} />
            </div>
            <div className="quote">
              <div className="now"><span>Link album</span><span className="lvl">CHIA SẺ</span></div>
              <div className="share dark">
                <input id="alShare" readOnly value={shareUrl || (!real.length && !cover ? 'Tạo bài hát để có link album' : !user && !MOCK ? 'Đăng nhập để tạo link album' : 'Đang lưu album…')} aria-label="Link album" onFocus={e => e.currentTarget.select()} />
                <button className="btn primary sm" disabled={!shareUrl} onClick={() => void copy()}>{copied ? 'Đã chép ✓' : 'Sao chép'}</button>
              </div>
            </div>
          </section>
        </div>
      </section>
    </StudioShell>
  );
}

// ── Album cong khai (/a/<code>) ─────────────────────────────────────────────
/**
 * Trinh phat album kieu link /a/ (khung video lyric, thanh tua, dieu khien, danh sach bai).
 * Dung cho trang nguoi nhan mo link va cot "Phong nghe" cua xuong album (xem truoc dung nhu ban gui di).
 */
function AlbumPlayer({meta, tracks, error = null, hint, request, onCur, children}: {
  meta: Meta | null;
  tracks: AlbumTrack[];
  error?: string | null;
  hint: string;
  /** Yeu cau phat 1 bai tu ben ngoai (bam vao bai o cot trai); `n` tang moi lan bam. */
  request?: {orderId: string; n: number} | null;
  /** Bao bai dang chon de cot trai to dam. */
  onCur?: (orderId: string | null) => void;
  children?: React.ReactNode;
}) {
  const [cur, setCur] = useState(0);
  const [pos, setPos] = useState(0);
  const [durs, setDurs] = useState<Record<string, number>>({});
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(0);
  const [auto, setAuto] = useState(true);
  const [note, setNote] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useLyricPlayer(canvas, meta ?? {title: '', forName: '', sub: '', theme: 'light', cover: null}, hint);
  // Gia tri moi nhat cho cac ham goi lai sau khi bai het (tranh dong gia tri cu)
  const live = useRef({tracks, cur, pos, shuffle, repeat, auto});
  live.current = {tracks, cur, pos, shuffle, repeat, auto};

  // Do dai tung bai cho danh sach (chi tai phan dau file, moi bai 1 lan)
  // Bai chua mo khoa: do doan nghe thu (40 giay)
  const urls = tracks.map(t => (t.unlocked ? t.audioUrl : t.previewUrl) ?? '').join('|');
  useEffect(() => {
    for (const t of tracks) {
      const src = t.unlocked ? t.audioUrl : t.previewUrl;
      if (t.sample || !src || durs[t.orderId]) continue;
      const a = new Audio();
      a.preload = 'metadata';
      a.onloadedmetadata = () => setDurs(d => ({...d, [t.orderId]: a.duration}));
      a.src = src;
    }
  }, [urls]);

  // Danh sach doi (vd bo chon bai dang phat): quay ve bai dau
  const ids = tracks.map(t => t.orderId).join('|');
  const T = tracks[cur] ?? tracks[0];
  useEffect(() => {
    if (cur < tracks.length) return;
    player.stop();
    setCur(0);
    setPos(0);
  }, [ids]);
  useEffect(() => onCur?.(T?.orderId ?? null), [T?.orderId]);

  useEffect(() => {
    if (meta && !player.isPlaying && pos === 0) player.still();
  }, [meta?.title, meta?.forName, meta?.sub, meta?.theme, meta?.cover, cur, hint, ids]);

  // Bai chua mo khoa chi phat 40 giay nghe thu
  const fullDur = (T && durs[T.orderId]) || 0;
  const dur = T && !T.unlocked && fullDur ? Math.min(PREVIEW_SEC, fullDur) : fullDur;
  const tick = useRef(-1);
  const onTick = (sec: number) => {
    const q = Math.floor(sec * 4);
    if (q !== tick.current) {
      tick.current = q;
      setPos(sec);
    }
  };

  const playFrom = async (i: number, from = 0) => {
    const L = live.current.tracks;
    if (!L[i]) return;
    setCur(i);
    setPos(from);
    const ended = await player.play(L[i], undefined, onTick, from).catch(e => {
      setNote(e instanceof Error ? e.message : String(e));
      return false;
    });
    if (ended) afterEnd(i);
  };
  const randomOther = (i: number) => {
    const n = live.current.tracks.length;
    if (n < 2) return i;
    let j = i;
    while (j === i) j = Math.floor(Math.random() * n);
    return j;
  };
  function afterEnd(i: number) {
    const {tracks: L, shuffle: sh, repeat: rp, auto: au} = live.current;
    if (rp === 2) return void playFrom(i);
    const last = i === L.length - 1;
    if (au && (sh || !last || rp === 1)) return void playFrom(sh ? randomOther(i) : (i + 1) % L.length);
    setPos(0);
  }
  const toggle = () => {
    if (player.isPlaying) return player.stop();
    const {cur: c, pos: p} = live.current;
    void playFrom(c, dur && p >= dur - 0.5 ? 0 : p);
  };
  const seek = (sec: number) => {
    if (player.isPlaying) void playFrom(cur, sec);
    else setPos(sec);
  };
  const skip = (d: number) => {
    if (!tracks.length) return;
    if (d < 0 && pos > 3) return void playFrom(cur);
    void playFrom(shuffle && d > 0 ? randomOther(cur) : (cur + d + tracks.length) % tracks.length);
  };

  // Bam bai o cot trai: phat bai do
  useEffect(() => {
    if (!request) return;
    const i = tracks.findIndex(t => t.orderId === request.orderId);
    if (i >= 0) void playFrom(i);
  }, [request?.n]);

  // Man hinh khoa dien thoai
  const ctl = useRef({toggle, skip, seek});
  ctl.current = {toggle, skip, seek};
  useEffect(() => {
    if (!T) return;
    mediaSession(
      {title: T.title, artist: T.recipient ? `Tặng ${T.recipient}` : 'Solsong', album: meta?.title || 'Solsong', cover: T.coverUrl ?? null},
      {
        play: () => !player.isPlaying && ctl.current.toggle(),
        pause: () => player.isPlaying && ctl.current.toggle(),
        previoustrack: () => ctl.current.skip(-1),
        nexttrack: () => ctl.current.skip(1),
        seekto: sec => ctl.current.seek(sec),
      },
    );
  }, [T, meta, player.isPlaying]);
  useEffect(() => () => mediaSession(null, {}), []);

  const share = async () => {
    const r = await shareLink(meta?.title || 'Album Solsong');
    if (r === 'copied') {
      setNote('Đã chép link album');
      setTimeout(() => setNote(''), 2000);
    }
  };
  const total = tracks.reduce((a, t) => a + (durs[t.orderId] ?? 0), 0);
  const repeatLabel = ['Lặp lại: tắt', 'Lặp lại: cả album', 'Lặp lại: 1 bài'][repeat];
  const thumb = (t: AlbumTrack) => t.coverUrl ?? meta?.cover?.src ?? null;

  return (
    <div className="sp pl">
      <div className="pl-top">
        <span className="pl-logo"><WaveMark width={22} height={17} className="pl-mark" />Solsong</span>
        <span>ALBUM DÀNH TẶNG</span>
      </div>
      {error ? (
        <div className="sp-hero">
          <h2>Không mở được album</h2>
          <p>{error}. Kiểm tra lại đường link người gửi chia sẻ.</p>
        </div>
      ) : (
        <>
          <div className="pl-art" onClick={toggle}>
            <canvas ref={canvas} width={540} height={960} aria-label="Video của album" />
          </div>
          <div className="pl-meta">
            <div>
              <h2>{T?.title ?? (tracks.length || !meta ? '…' : 'Album chưa có bài nào')}</h2>
              {T && <p>{T.recipient ? <>Tặng <b>{T.recipient}</b> · </> : null}Bài {tracks.indexOf(T) + 1}/{tracks.length}</p>}
            </div>
            <IconBtn label="Chia sẻ album" onClick={() => void share()}>{Icon.share}</IconBtn>
          </div>
          {note && <p className="pl-note" aria-live="polite">{note}</p>}
          <Seek t={pos} dur={dur} onSeek={seek} />
          <div className="pl-ctl">
            <IconBtn label={shuffle ? 'Trộn bài: bật' : 'Trộn bài: tắt'} on={shuffle} disabled={tracks.length < 2} onClick={() => setShuffle(v => !v)}>{Icon.shuffle}</IconBtn>
            <IconBtn label="Bài trước" big disabled={!tracks.length} onClick={() => skip(-1)}>{Icon.prev}</IconBtn>
            <PlayBtn playing={player.isPlaying} disabled={!tracks.length} onClick={toggle} />
            <IconBtn label="Bài sau" big disabled={!tracks.length} onClick={() => skip(1)}>{Icon.next}</IconBtn>
            <RepeatBtn mode={repeat} label={repeatLabel} onClick={() => setRepeat(r => (r + 1) % 3)} />
          </div>
          {tracks.length > 0 && (
            <div className="pl-list">
              <div className="grab" />
              <h3>{meta?.title || 'Album'}</h3>
              <p className="pl-sub">
                {[meta?.forName && `Dành tặng ${meta.forName}`, `${tracks.length} bài`, total ? `${Math.max(1, Math.round(total / 60))} phút` : ''].filter(Boolean).join(' · ')}
              </p>
              {tracks.map((t, i) => (
                <button
                  type="button"
                  key={t.orderId}
                  className={['pl-trk', i === cur && 'cur', i === cur && !player.isPlaying && 'paused'].filter(Boolean).join(' ')}
                  aria-current={i === cur}
                  onClick={() => (i === cur ? toggle() : void playFrom(i))}>
                  <span className="th">
                    {thumb(t) ? <img src={thumb(t)!} alt="" loading="lazy" /> : null}
                    <span className="eq"><i /><i /><i /></span>
                  </span>
                  <span className="txt"><b>{t.title}</b><small>{String(i + 1).padStart(2, '0')}{t.recipient ? ` · Tặng ${t.recipient}` : ''}</small></span>
                  <span className="dur">{durs[t.orderId] ? tsec(durs[t.orderId]) : ''}</span>
                </button>
              ))}
              {tracks.length > 1 && (
                <div className="pl-auto">
                  <div><b>Tự động phát bài tiếp</b><small>Hết bài này sẽ sang bài sau trong album</small></div>
                  <button type="button" role="switch" aria-checked={auto} aria-label="Tự động phát bài tiếp" className={auto ? 'sw' : 'sw off'} onClick={() => setAuto(v => !v)} />
                </div>
              )}
            </div>
          )}
        </>
      )}
      {children}
    </div>
  );
}

export function AlbumPublic({code, onCreate}: {code: string; onCreate: () => void}) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [tracks, setTracks] = useState<AlbumTrack[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAlbum(code)
      .then(async a => {
        const cover = a.coverUrl ? await loadImage(a.coverUrl).catch(() => null) : null;
        setMeta({title: a.title, forName: a.forName, sub: a.sub, theme: a.theme, cover});
        setTracks(a.tracks.map(t => ({...t, unlocked: true})));
        document.title = `${a.title || 'Album'} · Solsong`;
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, [code]);

  return (
    <div className="studio sp-page">
      <AlbumPlayer meta={meta} tracks={tracks} error={error} hint="Bấm ▶ để nghe album">
        <div className="sp-foot">
          <p>Được tạo trên <b>Solsong</b> — Sound you can see.</p>
          <button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button>
          <ReportLink songs={tracks.filter(t => t.shareCode).map(t => ({share: t.shareCode!, title: t.title}))} />
        </div>
      </AlbumPlayer>
      <LegalStrip />
    </div>
  );
}
