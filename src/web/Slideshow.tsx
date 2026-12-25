// Video anh ky niem (slideshow, mua them) trong the "Da mo khoa" cua man ket qua (mockups/slideshow.html):
// chua mua -> dong khoa co gia; da mua -> tai anh, sap xep, chon kieu (C) -> xem truoc tren canvas (D1)
// -> dang dung (D2) -> video xong, tai MP4, ban ngang, hien tren trang nguoi nhan (E).
import {useEffect, useMemo, useRef, useState, type DragEvent} from 'react';
import type {LyricTiming} from '../shared/album';
import {PRICES, takeLyrics, type OrderView} from '../shared/catalog';
import {planSegments, SLIDE_MAX, SLIDE_MIN, SLIDE_RENDERS, STYLE_INFO, type SlidePhoto, type SlideRatio, type SlideshowView, type SlideStyle,
  type SlideVideoView} from '../shared/slideshow';
import {getTiming, MOCK} from './api';
import {OwnerVideo} from './OwnerVideo';
import {loadBitmap, paintSlides, type PaintPhoto} from './slidePaint';
import {addSlidePhoto, audioDuration, getSlides, mockSamplePhotos, preparePhoto, renderSlides, saveSlides} from './slidesApi';

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const ACTIVE = ['timing', 'uploading', 'rendering', 'saving'];
const RATIO_LABEL: Record<SlideRatio, string> = {'9:16': 'dọc 9:16', '16:9': 'ngang 16:9'};
const STYLES: SlideStyle[] = ['gentle', 'lively', 'polaroid'];

export function SlideshowBox({order, open, onBuy}: {order: OrderView; open: boolean; onBuy: () => Promise<void>}) {
  const [buying, setBuying] = useState(false);
  if (!order.slideshowPaid) {
    return (
      <div className="dlbox">
        <div className="lock ss-lockrow">
          <div className="ss-thumb" aria-hidden="true">🎞️</div>
          <div style={{flex: 1}}>
            <b>Video ảnh kỷ niệm</b>
            <small>Ảnh của hai người chạy theo bài hát, lời hiện đúng lúc hát. Khung dọc cho Zalo, TikTok và khung ngang.</small>
          </div>
          {open ? (
            <button className="btn primary sm" disabled={buying} onClick={() => { setBuying(true); void onBuy().finally(() => setBuying(false)); }}>
              {buying ? 'Đang xác nhận…' : vnd(PRICES.slideshow)}
            </button>
          ) : <em className="soontag">Sắp ra mắt</em>}
        </div>
      </div>
    );
  }
  return <SlideshowPaid order={order} />;
}

function SlideshowPaid({order}: {order: OrderView}) {
  const [view, setView] = useState<SlideshowView | null>(null);
  const [mode, setMode] = useState<'edit' | 'preview' | 'result' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ratio, setRatio] = useState<SlideRatio>('9:16');
  const [shown, setShown] = useState<SlideRatio | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = order.pick ?? String(order.chosen ?? 0);
  const audioUrl = (pick === 'acoustic' ? order.acoustic?.take?.audioUrl : order.takes[Number(pick)]?.audioUrl) ?? null;

  const anyActive = !!view && Object.values(view.videos).some(v => v && ACTIVE.includes(v.status));
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      getSlides(order.id)
        .then(v => {
          if (stop) return;
          setView(v);
          if (Object.values(v.videos).some(x => x && ACTIVE.includes(x.status))) timer = setTimeout(load, 3000);
        })
        .catch(e => !stop && setErr(e instanceof Error ? e.message : String(e)));
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [order.id, anyActive]);

  if (!view) return <div className="dlbox"><h4>Video ảnh kỷ niệm <span className="tag">Đã mua ✓</span></h4><p>{err ?? 'Đang tải…'}</p></div>;
  const hasVideo = Object.values(view.videos).some(v => v && (v.url || ACTIVE.includes(v.status) || v.status === 'failed'));
  const m = mode ?? (hasVideo ? 'result' : 'edit');

  const start = async (r: SlideRatio, from?: SlideRatio) => {
    if (!audioUrl) return setErr('Chưa có file nhạc của bản đang gửi đi.');
    setBusy(true);
    setErr(null);
    try {
      const dur = await audioDuration(audioUrl);
      setView(await renderSlides(order.id, r, dur, from));
      setShown(r);
      setMode('result');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dlbox ss-box">
      {m === 'edit' && <Editor order={order} view={view} setView={setView} ratio={ratio} setRatio={setRatio} onPreview={() => setMode('preview')} onLater={hasVideo ? () => setMode('result') : null} />}
      {m === 'preview' && audioUrl && (
        <Preview order={order} view={view} ratio={ratio} audioUrl={audioUrl} pick={pick} busy={busy} onBack={() => setMode('edit')} onRender={() => void start(ratio)} />
      )}
      {m === 'result' && <Result view={view} setView={setView} shown={shown} setShown={setShown} orderId={order.id} busy={busy} onEdit={() => setMode('edit')} onStart={start} />}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

function Steps({at}: {at: 0 | 1 | 2}) {
  const names = ['Ảnh', 'Xem trước', 'Tải về'];
  return (
    <div className="ss-steps">
      {names.map((n, i) => <span key={n} className={i < at ? 'ok' : i === at ? 'on' : undefined}>{i + 1} · {n}{i < at ? ' ✓' : ''}</span>)}
    </div>
  );
}

// ── C. Tai anh, sap xep, chon kieu ───────────────────────────────────────────────────────────────────

function Editor({order, view, setView, ratio, setRatio, onPreview, onLater}: {
  order: OrderView; view: SlideshowView; setView: (v: SlideshowView) => void; ratio: SlideRatio; setRatio: (r: SlideRatio) => void;
  onPreview: () => void; onLater: (() => void) | null;
}) {
  const photos = view.cfg.photos;
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [upl, setUpl] = useState<{done: number; total: number} | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const cur = photos.find(p => p.id === sel) ?? null;
  const noRenders = view.rendersLeft <= 0 && !view.currentRendered;

  const save = (patch: Parameters<typeof saveSlides>[1]) => {
    setErr(null);
    saveSlides(order.id, patch).then(setView, e => setErr(e instanceof Error ? e.message : String(e)));
  };
  const savePhotos = (list: SlidePhoto[]) => {
    setView({...view, cfg: {...view.cfg, photos: list as SlideshowView['cfg']['photos']}});
    save({photos: list.map(p => ({id: p.id, fx: p.fx, fy: p.fy}))});
  };
  const move = (id: string, to: number) => {
    const list = [...photos];
    const from = list.findIndex(p => p.id === id);
    if (from < 0) return;
    const [x] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(list.length, to > from ? to - 1 : to)), 0, x);
    savePhotos(list);
  };
  const upload = async (files: FileList | File[]) => {
    const list = [...files].filter(f => f.type.startsWith('image/') || /\.(hei[cf]|jpe?g|png|webp)$/i.test(f.name));
    const skipped = files.length - list.length;
    const room = SLIDE_MAX - photos.length;
    const take = list.slice(0, Math.max(0, room));
    setErr(skipped ? 'Hiện chỉ nhận ảnh, các tệp khác đã được bỏ qua.' : list.length > room ? `Tối đa ${SLIDE_MAX} ảnh, đã bỏ bớt ${list.length - room} ảnh.` : null);
    setUpl({done: 0, total: take.length});
    for (let i = 0; i < take.length; i++) {
      try {
        setView(await addSlidePhoto(order.id, await preparePhoto(take[i])));
      } catch (e) {
        setErr(`${take[i].name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      setUpl({done: i + 1, total: take.length});
    }
    setUpl(null);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
  };
  const setFocus = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!cur) return;
    const r = e.currentTarget.getBoundingClientRect();
    const fx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const fy = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    savePhotos(photos.map(p => (p.id === cur.id ? {...p, fx: Math.round(fx * 1000) / 1000, fy: Math.round(fy * 1000) / 1000} : p)));
  };

  return (
    <div className="ss-card">
      <Steps at={0} />
      <h3>Video ảnh kỷ niệm</h3>
      <p className="sub">Cho bài <b>“{order.title ?? 'Bài hát của bạn'}”</b> · bản đang gửi đi</p>

      <div className={`ss-drop${dropping ? ' on' : ''}`} onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)} onDrop={onDrop}>
        <b>Kéo ảnh vào đây</b>
        <small>JPG, PNG, WebP, HEIC từ iPhone · từ {SLIDE_MIN} đến {SLIDE_MAX} ảnh</small>
        <div className="row">
          <button className="btn primary sm" disabled={!!upl || photos.length >= SLIDE_MAX} onClick={() => input.current?.click()}>＋ Chọn ảnh</button>
          {MOCK && photos.length === 0 && <button className="btn outline sm" onClick={() => void mockSamplePhotos(order.id).then(setView)}>Dùng ảnh mẫu</button>}
        </div>
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={e => { if (e.target.files) void upload(e.target.files); e.target.value = ''; }} />
      </div>
      {upl && <p className="ss-hint" aria-live="polite">Đang tải ảnh {upl.done + 1 > upl.total ? upl.total : upl.done + 1} / {upl.total}…</p>}

      <div className="ss-count">
        <span><b>{photos.length}</b> / {SLIDE_MAX} ảnh</span>
        <span>{photos.length < SLIDE_MIN ? `Cần ít nhất ${SLIDE_MIN} ảnh` : 'Nên có từ 8 ảnh cho bài 2 phút'}</span>
      </div>
      {photos.length > 0 && (
        <div className="ss-grid">
          {photos.map((p, i) => (
            <div
              key={p.id}
              className={`ss-tile${sel === p.id ? ' sel' : ''}${drag === p.id ? ' drag' : ''}${over === i && drag && drag !== p.id ? ' over' : ''}`}
              draggable
              onDragStart={e => { setDrag(p.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={e => { if (drag) { e.preventDefault(); setOver(i); } }}
              onDragEnd={() => { setDrag(null); setOver(null); }}
              onDrop={e => { e.preventDefault(); e.stopPropagation(); if (drag) move(drag, i); setDrag(null); setOver(null); }}
              onClick={() => setSel(sel === p.id ? null : p.id)}
              title="Bấm để chọn điểm chính, kéo để đổi thứ tự"
            >
              <img src={p.url} alt={`Ảnh ${i + 1}`} draggable={false} />
              <span className="n">{i + 1}</span>
              <button className="x" aria-label={`Bỏ ảnh ${i + 1}`} onClick={e => { e.stopPropagation(); savePhotos(photos.filter(x => x.id !== p.id)); if (sel === p.id) setSel(null); }}>✕</button>
            </div>
          ))}
          {photos.length < SLIDE_MAX && <button className="ss-add" aria-label="Thêm ảnh" onClick={() => input.current?.click()}>＋</button>}
        </div>
      )}
      {photos.length > 0 && <p className="ss-hint">Ảnh 1 hiện lúc nhạc dạo cùng tên bài, ảnh cuối giữ đến hết bài. Kéo ảnh để đổi thứ tự.</p>}

      {cur && (
        <div className="ss-focus">
          <div className="ss-fimg" onClick={setFocus}>
            <img src={cur.url} alt="" draggable={false} />
            <span className="dot" style={{left: `${cur.fx * 100}%`, top: `${cur.fy * 100}%`}} />
          </div>
          <div style={{flex: 1}}>
            <b>Ảnh {photos.indexOf(cur) + 1} · điểm chính</b>
            <small>Chạm vào chỗ quan trọng (thường là khuôn mặt). Video sẽ phóng dần về chỗ đó, và giữ chỗ đó khi cắt ảnh cho khung dọc hoặc ngang.</small>
            <div className="ss-act" style={{marginTop: 8, flexWrap: 'wrap'}}>
              <button className="btn ghost sm dark" disabled={photos.indexOf(cur) === 0} onClick={() => move(cur.id, photos.indexOf(cur) - 1)}>← Lên trước</button>
              <button className="btn ghost sm dark" disabled={photos.indexOf(cur) === photos.length - 1} onClick={() => move(cur.id, photos.indexOf(cur) + 2)}>Ra sau →</button>
              <button className="btn ghost sm dark" onClick={() => savePhotos(photos.map(p => (p.id === cur.id ? {...p, fx: 0.5, fy: 0.38} : p)))}>↺ Về giữa ảnh</button>
            </div>
          </div>
        </div>
      )}

      <p className="ss-sec">Kiểu chuyển cảnh</p>
      <div className="ss-opts">
        {STYLES.map(s => (
          <button key={s} className={`ss-opt${view.cfg.style === s ? ' on' : ''}`} aria-pressed={view.cfg.style === s} onClick={() => { setView({...view, cfg: {...view.cfg, style: s}}); save({style: s}); }}>
            <div className={`ss-oimg ${s}`} aria-hidden="true">{s === 'polaroid' ? <span className="ss-pol"><i /></span> : s === 'lively' ? '⚡' : '🌅'}</div>
            <b>{STYLE_INFO[s].label}</b>
            <small>{STYLE_INFO[s].desc}</small>
          </button>
        ))}
      </div>

      <p className="ss-sec">Khung hình</p>
      <div className="ss-seg" role="radiogroup" aria-label="Khung hình">
        <button className={ratio === '9:16' ? 'on' : undefined} aria-pressed={ratio === '9:16'} onClick={() => setRatio('9:16')}>Dọc 9:16 · Zalo, TikTok</button>
        <button className={ratio === '16:9' ? 'on' : undefined} aria-pressed={ratio === '16:9'} onClick={() => setRatio('16:9')}>Ngang 16:9 · YouTube, TV</button>
      </div>

      <div className="ss-line">
        <div><b>Hiện lời bài hát</b><small>Chữ đang hát sáng lên đúng lúc, phía dưới khung</small></div>
        <button className={`ss-sw${view.cfg.lyrics ? '' : ' off'}`} role="switch" aria-checked={view.cfg.lyrics} aria-label="Hiện lời bài hát"
          onClick={() => { setView({...view, cfg: {...view.cfg, lyrics: !view.cfg.lyrics}}); save({lyrics: !view.cfg.lyrics}); }} />
      </div>

      <p className="ss-priv">Ảnh chỉ dùng để dựng video này. Người có đường link chia sẻ sẽ xem được video. Xoá tài khoản thì ảnh cũng bị xoá.</p>
      {noRenders && <p className="err" role="alert">Bạn đã dùng hết {SLIDE_RENDERS} lần tạo video. Sửa ảnh lúc này sẽ không tạo được video mới.</p>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="ss-act">
        {onLater && <button className="btn ghost sm dark" onClick={onLater}>← Video đã có</button>}
        <button className="btn primary" disabled={photos.length < SLIDE_MIN || !!upl} onClick={onPreview}>Xem trước →</button>
      </div>
    </div>
  );
}

// ── D1. Xem truoc ────────────────────────────────────────────────────────────────────────────────────

function Preview({order, view, ratio, audioUrl, pick, busy, onBack, onRender}: {
  order: OrderView; view: SlideshowView; ratio: SlideRatio; audioUrl: string; pick: string; busy: boolean; onBack: () => void; onRender: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [imgs, setImgs] = useState<Map<string, HTMLImageElement>>(new Map());
  const [dur, setDur] = useState(0);
  const [timing, setTiming] = useState<LyricTiming | null>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const photos = view.cfg.photos;

  useEffect(() => {
    let stop = false;
    void Promise.all(photos.map(p => loadBitmap(p.url).then(img => [p.id, img] as const, () => null))).then(list => {
      if (!stop) setImgs(new Map(list.filter((x): x is readonly [string, HTMLImageElement] => !!x)));
    });
    return () => { stop = true; };
  }, [photos.map(p => p.id).join()]);
  useEffect(() => {
    if (!dur) return;
    getTiming(order.id, pick, dur, takeLyrics(order, pick) ?? undefined).then(setTiming, () => setTiming(null));
  }, [dur, pick]);

  const segs = useMemo(() => planSegments(photos.length, (timing?.lines ?? []).map(l => l.start), dur || 1), [photos.length, timing, dur]);
  const frame = useMemo(() => ({
    ratio, style: view.cfg.style, segs, dur: dur || 1,
    photos: photos.map(p => ({...p, img: imgs.get(p.id) ?? null}) as PaintPhoto),
    title: order.title ?? 'Bài hát của bạn',
    forLine: order.recipient ? `Dành tặng ${order.recipient}${order.sender ? ` · từ ${order.sender}` : ''}` : '',
    timing: view.cfg.lyrics ? timing : null,
  }), [ratio, view.cfg.style, view.cfg.lyrics, segs, imgs, timing, dur]);

  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (!c) return;
    if (!playing) return void paintSlides(c, audio.current?.currentTime ?? 0, frame);
    let raf = 0;
    const loop = () => {
      paintSlides(c, audio.current?.currentTime ?? 0, frame);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [playing, frame, t]);
  useEffect(() => () => audio.current?.pause(), []);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = audio.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(dur - 0.1, ((e.clientX - r.left) / r.width) * dur));
    setT(a.currentTime);
  };
  const cur = segs.findIndex(s => t < s.end);
  const portrait = ratio === '9:16';
  const free = view.currentRendered;

  return (
    <div className="ss-card">
      <Steps at={1} />
      <div className={`ss-phone${portrait ? '' : ' land'}`} onClick={toggle}>
        <canvas ref={canvas} width={portrait ? 360 : 640} height={portrait ? 640 : 360} aria-label="Xem trước video ảnh" />
        {!playing && <div className="play"><span>▶</span></div>}
      </div>
      <div className="ss-scrub">
        <span>{mmss(t)}</span>
        <div className="bar2" onClick={seek} role="slider" aria-label="Tua" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(t)}>
          <i style={{width: dur ? `${(t / dur) * 100}%` : 0}} />
          {segs.slice(1).map(s => <u key={s.start} style={{left: `${(s.start / (dur || 1)) * 100}%`}} />)}
        </div>
        <span>{dur ? mmss(dur) : '–:––'}</span>
      </div>
      <p className="ss-note">Ảnh {Math.max(1, cur + 1)} / {photos.length} · {STYLE_INFO[view.cfg.style].label} · {portrait ? '9:16' : '16:9'}{view.cfg.lyrics && timing && !timing.measured ? ' · lời đang khớp với giọng hát' : ''}</p>
      <audio ref={audio} src={audioUrl} preload="metadata" onLoadedMetadata={e => setDur(e.currentTarget.duration)} onTimeUpdate={e => setT(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <div className="ss-act">
        <button className="btn ghost sm dark" onClick={onBack}>← Sửa ảnh</button>
        <button className="btn primary" disabled={busy || (!free && view.rendersLeft <= 0)} onClick={() => { audio.current?.pause(); onRender(); }}>{busy ? 'Đang gửi…' : 'Tạo video'}</button>
      </div>
      <p className="ss-note">{free ? 'Bộ ảnh này đã tạo video, làm thêm khung khác không tính lượt.' : view.rendersLeft > 0 ? <>Còn <b>{view.rendersLeft}</b> lần tạo video. Tạo xong vẫn sửa ảnh và tạo lại được.</> : `Đã dùng hết ${SLIDE_RENDERS} lần tạo video.`}</p>
    </div>
  );
}

// ── D2 + E. Dang dung / ket qua ──────────────────────────────────────────────────────────────────────

const STAGES: {key: string; label: (v: SlideVideoView) => string}[] = [
  {key: 'timing', label: () => 'Khớp lời với giọng hát'},
  {key: 'uploading', label: v => `Chuẩn bị ${v.photoCount} ảnh`},
  {key: 'rendering', label: () => 'Dựng hình theo bài hát'},
  {key: 'saving', label: () => 'Ghép nhạc, xuất file'},
];

function Result({view, setView, shown, setShown, orderId, busy, onEdit, onStart}: {
  view: SlideshowView; setView: (v: SlideshowView) => void; shown: SlideRatio | null; setShown: (r: SlideRatio) => void; orderId: string; busy: boolean;
  onEdit: () => void; onStart: (r: SlideRatio, from?: SlideRatio) => Promise<void>;
}) {
  const ratios = (['9:16', '16:9'] as SlideRatio[]).filter(r => view.videos[r]);
  const r = shown && view.videos[shown] ? shown : ratios.find(x => ACTIVE.includes(view.videos[x]!.status)) ?? ratios[0];
  const v = r ? view.videos[r]! : null;
  const other: SlideRatio = r === '9:16' ? '16:9' : '9:16';
  const active = !!v && ACTIVE.includes(v.status);
  const otherActive = !!view.videos[other] && ACTIVE.includes(view.videos[other]!.status);
  const stale = !!v?.url && v.version !== view.version;
  const toggleShare = () => {
    setView({...view, onShare: !view.onShare});
    saveSlides(orderId, {onShare: !view.onShare}).then(setView, () => {});
  };
  if (!v || !r) return null;
  const at = STAGES.findIndex(s => s.key === v.status);
  return (
    <div className="ss-res">
      <h4>Video ảnh kỷ niệm <span className="tag">Đã mua ✓</span></h4>
      {ratios.length > 1 && (
        <div className="ss-seg" style={{margin: '6px 0 4px'}}>
          {ratios.map(x => <button key={x} className={x === r ? 'on' : undefined} onClick={() => setShown(x)}>{x === '9:16' ? 'Dọc 9:16' : 'Ngang 16:9'}</button>)}
        </div>
      )}
      {active ? (
        <div className="ss-wait">
          <div className="row"><span className="spin" /><div><b>Đang dựng video {RATIO_LABEL[r]}…</b><small>Khoảng 2–3 phút. Bạn có thể đóng trang, xong Solsong gửi email cho bạn.</small></div></div>
          <div className="ss-prog"><i style={{width: `${Math.max(8, ((at + 0.5) / STAGES.length) * 100)}%`}} /></div>
          <ul className="ss-stages">
            {STAGES.map((s, i) => <li key={s.key} className={i < at ? 'ok' : i === at ? 'run' : 'todo'}>{s.label(v)}</li>)}
          </ul>
          {v.url && <p className="ss-meta">Video cũ vẫn xem được cho tới khi bản mới xong.</p>}
        </div>
      ) : null}
      {v.url && !active && (
        <>
          <div className={`ss-video${r === '9:16' ? '' : ' land'}`}>
            <OwnerVideo key={`${r}${v.version}`} src={v.url} refresh={() => getSlides(orderId).then(x => { setView(x); return x.videos[r]?.url; })} />
          </div>
          <p className="ss-meta" style={{textAlign: 'center'}}>
            {v.duration ? `${mmss(v.duration)} · ` : ''}{RATIO_LABEL[r]} · {v.photoCount} ảnh{v.size ? ` · MP4 ${Math.round(v.size / 1e6)} MB` : ''}
          </p>
          {stale && <p className="ss-meta" style={{textAlign: 'center'}}>Đây là video của bộ ảnh trước. Bộ ảnh mới chưa tạo video.</p>}
          <div className="ss-dl">
            <a className="btn primary sm" href={v.downloadUrl ?? v.url} download>⬇ Tải video · MP4</a>
            {!view.videos[other]?.url && !otherActive && (
              <button className="btn outline sm" disabled={busy} onClick={() => void onStart(other, r)}>＋ Bản {other === '16:9' ? 'ngang 16:9' : 'dọc 9:16'} · không tính lượt</button>
            )}
            {(view.rendersLeft > 0 || view.currentRendered) && <button className="btn outline sm" onClick={onEdit}>✎ Sửa ảnh và tạo lại</button>}
          </div>
        </>
      )}
      {v.status === 'failed' && (
        <div className="ss-fail">
          <p className="err" role="alert">{v.error ?? 'Chưa dựng được video lần này.'}</p>
          <button className="btn primary sm" disabled={busy} onClick={() => void onStart(r)}>Thử lại</button>
          <button className="btn ghost sm dark" onClick={onEdit}>✎ Sửa ảnh</button>
        </div>
      )}
      <div className="ss-line">
        <div><b>Hiện trên trang người nhận</b><small>Người mở link chia sẻ xem video thay cho hình chữ chạy, và tải được MP4</small></div>
        <button className={`ss-sw${view.onShare ? '' : ' off'}`} role="switch" aria-checked={view.onShare} aria-label="Hiện trên trang người nhận" onClick={toggleShare} />
      </div>
      <p className="ss-left">
        {view.rendersLeft > 0 ? `Còn ${view.rendersLeft} lần tạo lại` : `Đã dùng hết ${SLIDE_RENDERS} lần tạo`}{' '}
        {Array.from({length: SLIDE_RENDERS}, (_, i) => <i key={i} className={i < view.rendersLeft ? undefined : 'u'} />)}
      </p>
    </div>
  );
}
