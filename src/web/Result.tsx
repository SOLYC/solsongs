// Man ket qua, dung theo ref/solsongs-v1.8.html: trinh phat va loi ben trai; ben phai la mo khoa
// (kem goi tai ve WAV + loi bai, ban acoustic), sau khi mo khoa la link chia se, trang nghe va goi tai ve. Thanh toan van gia lap.
import {Fragment, useEffect, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {MAX_REGENS, PRICES, takeLyrics, type OrderView, type RegenMode, type Take} from '../shared/catalog';
import {useAccount} from './account';
import {MOCK, type PaymentAttemptView} from './api';
import {KaraokeBox} from './KaraokeBox';
import {SingVideoBox} from './SingVideo';
import {SlideshowBox} from './Slideshow';
import {StudioShell} from './StudioShell';
import {saveBlob, toWav} from './wav';

const PREVIEW_SEC = 40;
const FADE_SEC = 2;

/** Nhung gi khach chon khi thanh toan. */
export type Purchase = {chosen: number; download: boolean; acoustic: boolean; karaoke: boolean; slideshow?: boolean; sing?: boolean; bankCode?: 'VNPAYQR'; forceNew?: boolean};

export const shareUrlOf = (code: string) => `${location.origin}/s/${code}${MOCK ? '?mock=1' : ''}`;
const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim();

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Diem bat dau nghe thu. Chua co moc dieu khuc tu Suno nen lay khoang 1/4 bai. */

const VIDEO_SOON = [
  ['Video ảnh kỷ niệm', 'Ảnh của hai người thành video chạy theo bài hát, lời hiện đúng lúc hát.'],
  ['Video bạn hát', 'Từ một ảnh chân dung, Solsong quay video người trong ảnh hát bài này.'],
];

export function Result({order, onPay, onBuyDownload, onBuyKaraoke, onBuySlideshow, onBuySing, onPick, onRegen, payError, videoOpen, paymentEnabled, paymentSimulated, paymentPaused, onPaused, paymentMessage, onNew, onHome, onAlbum}: {
  order: OrderView;
  onPay: (p: Purchase) => Promise<PaymentAttemptView | void>;
  onBuyDownload: (bankCode?: 'VNPAYQR') => Promise<void>;
  /** Mua karaoke sau khi da mo khoa. */
  onBuyKaraoke: (bankCode?: 'VNPAYQR') => Promise<void>;
  /** Mua video anh ky niem sau khi da mo khoa. */
  /** Video da mo ban; chua thi hien "Sap ra mat". */
  videoOpen: boolean;
  onBuySlideshow: (bankCode?: 'VNPAYQR') => Promise<void>;
  /** Mua "Video ban hat" sau khi da mo khoa. */
  onBuySing: (bankCode?: 'VNPAYQR') => Promise<void>;
  /** Doi ban gui di (link chia se, album) sau khi mo khoa. */
  onPick: (take: string) => void;
  /** Tao lai 2 ban moi (chi sau khi mo khoa). */
  onRegen: (mode: RegenMode) => Promise<void>;
  payError: string | null;
  paymentEnabled: boolean;
  /** Ban thu v1: bam la mo khoa, khong qua cong VNPAY. */
  paymentSimulated: boolean;
  /** Dang tam dung thanh toan: nut van bam duoc, chi mo cua so bao. */
  paymentPaused: boolean;
  onPaused: () => void;
  paymentMessage: string | null;
  onNew: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const isPaid = order.unlocked;
  const {user, openGate, openChat} = useAccount();
  // Demo is a 40 s preview until the song is unlocked, logged in or not (2026-12-07; v3.4 gave logged-in users the full song).
  const canFull = isPaid;
  const songTitle = order.title ?? 'Bài hát của bạn';
  const [takeIdx, setTakeIdxState] = useState(() =>
    order.pick === 'acoustic' && order.acoustic?.take ? order.takes.length : Number(order.pick ?? order.chosen ?? 0) || 0,
  );
  // Sau khi mo khoa, ban dang chon la ban gui di: link chia se va album phat ban nay
  const setTakeIdx = (i: number) => {
    setTakeIdxState(i);
    if (order.unlocked) onPick(i < order.takes.length ? String(i) : 'acoustic');
  };
  const [playing, setPlaying] = useState<number | null>(null);
  // "Giong cua toi": nghe ban da doi giong (mac dinh) hay ban ca si AI goc
  const [singer, setSinger] = useState(false);
  const hasSinger = order.takes.some(t => t.singerUrl);
  const [progress, setProgress] = useState(0);
  const [isPaying, setIsPaying] = useState(false);
  const [wantDownload, setWantDownload] = useState(false);
  const [wantAcoustic, setWantAcoustic] = useState(false);
  const [wantKaraoke, setWantKaraoke] = useState(false);
  const [wantSlideshow, setWantSlideshow] = useState(false);
  const [wantSing, setWantSing] = useState(false);
  const [bankCode, setBankCode] = useState<'card' | 'VNPAYQR'>('VNPAYQR');
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [qrAttempt, setQrAttempt] = useState<PaymentAttemptView | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!qrAttempt?.qrContent) { setQrDataUrl(null); return; }
    let active = true;
    void QRCode.toDataURL(qrAttempt.qrContent, {width: 240, margin: 2}).then(u => { if (active) setQrDataUrl(u); }).catch(() => { if (active) setQrDataUrl(null); });
    return () => { active = false; };
  }, [qrAttempt?.qrContent]);
  useEffect(() => {
    if (!checkoutOpen || !qrAttempt?.expiresAt) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [checkoutOpen, qrAttempt?.expiresAt]);
  const remainingSec = qrAttempt?.expiresAt ? Math.max(0, Math.floor((qrAttempt.expiresAt - nowMs) / 1000)) : null;
  const qrExpired = remainingSec !== null && remainingSec <= 0;
  const [copied, setCopied] = useState(false);
  const [isBuying, setIsBuying] = useState(false);
  const [isBuyingKaraoke, setIsBuyingKaraoke] = useState(false);
  const [making, setMaking] = useState<string | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const acoustic = order.acoustic;
  // Ban acoustic (neu da thu xong) dung sau 2 ban chinh, chi phat/tai, khong dung lam nen MV
  const tracks: {take: Take; label: string}[] = [
    ...order.takes.map((take, i) => ({take, label: `Bản ${i + 1}`})),
    ...(acoustic?.take ? [{take: acoustic.take, label: 'Bản acoustic'}] : []),
  ];

  // Tao lai: moi luot 2 ban. Luot 1 la luc dien bang hoi; luot loi khong tinh
  const readyRegens = order.regens.filter(g => g.status === 'ready');
  const runningRegen = order.regens.find(g => g.status === 'running') ?? null;
  const lastRegen = order.regens.at(-1);
  const failedRegen = lastRegen?.status === 'failed' ? lastRegen : null;
  const roundCount = 1 + readyRegens.length;
  const showRounds = roundCount > 1 || !!runningRegen;
  const used = 1 + order.regens.filter(g => g.status !== 'failed').length;
  const left = Math.max(0, 1 + order.regensMax - used);
  const roundKind = (r: number) => (r === 0 ? (order.ownLyrics ? 'Lời của bạn' : 'Lời gốc') : readyRegens[r - 1]?.mode === 'lyrics' ? 'Lời mới' : 'Giữ lời, nhạc mới');
  const roundOf = (i: number) => (i < order.takes.length ? (order.takes[i].round ?? 0) : 0);
  /** Loi cua ban dang chon: ban tao lai dung loi cua luot do, ban acoustic dung loi goc. */
  const lyricsAt = (i: number) => takeLyrics(order, i < order.takes.length ? String(i) : 'acoustic');
  const [choosing, setChoosing] = useState(false);
  const [mode, setMode] = useState<RegenMode>('music');
  const [isRegenning, setIsRegenning] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const regen = async () => {
    setIsRegenning(true);
    setRegenError(null);
    try {
      await onRegen(order.ownLyrics ? 'music' : mode);
      setChoosing(false);
    } catch (e) {
      setRegenError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsRegenning(false);
    }
  };

  // Suno khong tra do dai bai: doc tu file mp3
  const [measured, setMeasured] = useState<Record<string, number>>({});
  useEffect(() => {
    for (const {take} of tracks) {
      const url = isPaid ? take.audioUrl : take.previewUrl;
      if (!url) continue;
      if (measured[url] || take.durationSec) continue;
      const a = new Audio();
      a.preload = 'metadata';
      a.onloadedmetadata = () => setMeasured(m => ({...m, [url]: a.duration}));
      a.src = url;
    }
  }, [tracks.length, measured]);
  const durationOf = (t: Take) => (t.audioUrl ? measured[t.audioUrl] : undefined) ?? t.durationSec ?? null;

  const stop = () => {
    if (audio) {
      audio.ontimeupdate = null;
      audio.onended = null;
      audio.onloadedmetadata = null;
      audio.pause();
    }
    setAudio(null);
    setPlaying(null);
    setProgress(0);
  };
  useEffect(() => () => audio?.pause(), [audio]);

  /** Chua thanh toan: phat doan nghe thu 40 giay (may chu cat san tu 1/4 bai) co mo dan dau cuoi. Da thanh toan: phat tron bai. */
  const play = (i: number) => {
    setLockNotice(null);
    if (playing === i) {
      stop();
      return;
    }
    stop();
    const t = tracks[i].take;
    const audioUrl = !isPaid ? t.previewUrl : singer && t.singerUrl ? t.singerUrl : t.audioUrl;
    if (!audioUrl) { setLockNotice('Bản nghe thử chưa sẵn sàng. Bạn thử lại sau ít phút nhé.'); return; }
    const el = new Audio(audioUrl);
    const isFull = isPaid;
    let start = 0;
    let len = 0;
    el.onloadedmetadata = () => {
      const dur = el.duration || 0;
      // Doan nghe thu da duoc may chu cat san: phat tu dau doan
      start = 0;
      len = isFull ? dur : Math.min(PREVIEW_SEC, dur);
      if (start > 0) el.currentTime = start;
    };
    el.ontimeupdate = () => {
      if (!len) return;
      const t = el.currentTime - start;
      setProgress(clamp01(t / len));
      if (isFull) return;
      el.volume = clamp01(Math.min(t / FADE_SEC, (len - t) / FADE_SEC));
      if (t >= len) {
        el.pause();
        setPlaying(null);
        setProgress(0);
        // End of the 40 s preview: ask guests to log in so they can unlock
        if (!user) openGate({kind: 'pay', title: songTitle});
      }
    };
    el.onended = () => {
      setPlaying(null);
      setProgress(0);
    };
    el.volume = isFull ? 1 : 0;
    void el.play().catch(() => setPlaying(null));
    setAudio(el);
    setPlaying(i);
  };

  const total =
    PRICES.song + (wantDownload ? PRICES.download : 0) + (wantAcoustic ? PRICES.acoustic : 0) + (wantKaraoke ? PRICES.karaoke : 0) + (wantSlideshow ? PRICES.slideshow : 0) + (wantSing ? PRICES.sing : 0);
  const payAfterLogin = useRef<'pay' | 'force' | null>(null);
  useEffect(() => {
    if (!user || !payAfterLogin.current) return;
    const forceNew = payAfterLogin.current === 'force';
    payAfterLogin.current = null;
    if (!paymentSimulated) setCheckoutOpen(true);
    void pay(forceNew);
  }, [user]);
  const pay = async (forceNew = false) => {
    stop();
    if (!user) {
      // Dang nhap xong moi thanh toan: effect ben duoi chay lai pay voi user moi (closure cu van thay user = null)
      payAfterLogin.current = forceNew ? 'force' : 'pay';
      setCheckoutOpen(false); // khong de khung thanh toan de len cua so dang nhap
      openGate({kind: 'pay', title: songTitle});
      return;
    }
    setIsPaying(true);
    try {
      const res = await onPay({chosen: Math.min(takeIdx, order.takes.length - 1), download: wantDownload, acoustic: wantAcoustic, karaoke: wantKaraoke, slideshow: wantSlideshow, sing: wantSing, ...(bankCode === 'VNPAYQR' ? {bankCode} : {}), forceNew});
      if (res?.qrContent) setQrAttempt(res);
    } finally {
      setIsPaying(false);
    }
  };
  const openCheckout = () => {
    if (paymentPaused) {
      stop();
      onPaused();
      return;
    }
    if (!MOCK && paymentSimulated) {
      void pay(false);
      return;
    }
    setCheckoutOpen(true);
    if (!MOCK && paymentEnabled && bankCode === 'VNPAYQR') {
      void pay(false);
    }
  };

  const shareUrl = order.shareCode ? shareUrlOf(order.shareCode) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      (document.getElementById('shareUrl') as HTMLInputElement | null)?.select();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  const buyDownload = async () => {
    setIsBuying(true);
    try {
      await onBuyDownload(bankCode === 'VNPAYQR' ? bankCode : undefined);
    } finally {
      setIsBuying(false);
    }
  };
  const buyKaraoke = async () => {
    setIsBuyingKaraoke(true);
    try {
      await onBuyKaraoke(bankCode === 'VNPAYQR' ? bankCode : undefined);
    } finally {
      setIsBuyingKaraoke(false);
    }
  };
  const title = order.title ?? 'Bài hát của bạn';
  /** MP3 da gan metadata (worker gan tag ID3). Mock khong co worker: dung file goc. */
  const mp3Url = (take: Take, i: number) => (MOCK ? take.audioUrl : `/api/orders/${order.id}/mp3/${i < order.takes.length ? i : 'acoustic'}`);
  const year = String(new Date(order.createdAt).getFullYear());
  /** Goi tai ve: giai ma file nhac thanh WAV ngay tren trinh duyet, giu metadata cua MP3. */
  const saveWav = async (take: Take, label: string, i: number) => {
    setMaking(label);
    setDlError(null);
    try {
      const info = {title, artist: 'Solsong', year, comment: 'solsong.ai', copyright: `© ${year} Solsong`};
      saveBlob(await toWav(mp3Url(take, i), info), `${fileName(title)} - ${label} (WAV).wav`);
    } catch (e) {
      setDlError(e instanceof Error ? e.message : String(e));
    } finally {
      setMaking(null);
    }
  };
  const shownLyrics = lyricsAt(takeIdx);
  const saveLyrics = () => {
    const txt = `${title}\n${order.recipient ? `Dành tặng ${order.recipient}\n` : ''}\n${(shownLyrics ?? []).map(s => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n')}\n`;
    saveBlob(new Blob([txt], {type: 'text/plain;charset=utf-8'}), `${fileName(title)} - loi bai hat.txt`);
  };

  // Khi chua mo khoa: chi hien ro tu dau den het dieu khuc dau tien
  const firstChorus = shownLyrics?.findIndex(s => s.kind === 'chorus') ?? -1;
  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum}>
      <section className="step on" data-step="result">
        <div className="r-hero">
          <div className="res-head">
            <span className="badge">{isPaid ? '✓ Bản đầy đủ đã mở khoá' : `🎁 Bản nghe thử miễn phí · ${PREVIEW_SEC} giây`}</span>
            <h1 className="q">Bài hát của bạn đã sẵn sàng.</h1>
            {order.shareRemoved && (
              <p className="err" role="alert">Link chia sẻ của bài này đã bị gỡ sau khi nhận báo cáo từ người nghe. Bài vẫn nằm trong tài khoản của bạn; nếu bạn cho rằng đây là nhầm lẫn, hãy gửi <a href="/khieu-nai">khiếu nại</a>.</p>
            )}
            <p className="sub">{isPaid
                ? roundCount > 1
                  ? `Bạn có ${order.takes.length} bản từ ${roundCount} lượt tạo. Chọn bản ưng nhất để gửi.`
                  : 'Cảm ơn bạn! Đây là bài hát trọn vẹn.'
                : `Nghe thử ${order.takes.length} bản và chọn bản bạn thích nhất. Thanh toán để mở khoá trọn bài.`}</p>
          </div>
        </div>

        <div className="r-grid">
          <div className="r-main">
            <div className="player">
              <p className="pk">♪ BÀI HÁT CỦA BẠN</p>
              <h3>{order.title ?? 'Bài hát của bạn'}</h3>
              <div className="for">{order.recipient ? `Dành tặng ${order.recipient}` : 'Lời của bạn'}{order.sender ? ` · từ ${order.sender}` : ''}</div>
              {order.myVoice && (hasSinger || order.voiceFailed) && (
                <div className="vsw">
                  {hasSinger && (
                    <div className="seg" role="tablist" aria-label="Giọng hát">
                      {([[false, '🎙 Giọng của tôi'], [true, 'Giọng ca sĩ AI']] as const).map(([v, label]) => (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          aria-selected={singer === v}
                          className={singer === v ? 'on' : undefined}
                          onClick={() => {
                            stop();
                            setSinger(v);
                          }}>
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  {order.voiceFailed && (
                    <p className="note">
                      {hasSinger ? 'Có bản chưa chuyển được sang giọng của bạn, bản đó đang là giọng ca sĩ AI.' : 'Lần này chưa chuyển được sang giọng của bạn, bạn đang nghe bản ca sĩ AI.'}
                    </p>
                  )}
                </div>
              )}
              <div className="takes">
                {tracks.map(({take, label}, i) => {
                  const dur = durationOf(take);
                  const r = roundOf(i);
                  const isAcoustic = i >= order.takes.length;
                  const head =
                    showRounds && (isAcoustic ? i === order.takes.length : i === 0 || roundOf(i - 1) !== r) ? (
                      <div key={`h${i}`} className="round-h">
                        {isAcoustic ? <>THÊM <span>· Bản phối mộc</span></> : <>LƯỢT {r + 1} <span>· {roundKind(r)}</span></>}
                      </div>
                    ) : null;
                  return [
                    head,
                    <div key={take.audioUrl + label} className={i === takeIdx ? 'take sel' : 'take'} onClick={() => setTakeIdx(i)}>
                      <div className="row">
                        <button
                          className="pbtn"
                          aria-label={playing === i ? `Dừng ${label}` : `Phát ${label}`}
                          onClick={e => {
                            e.stopPropagation();
                            setTakeIdx(i);
                            play(i);
                          }}>
                          {playing === i ? '❚❚' : '▶'}
                        </button>
                        <div>
                          <b>{label}</b>
                          {label === 'Bản acoustic' && <span className="tag">Bản phối mộc</span>}
                          {i === 0 && <span className="tag">Gợi ý</span>}
                          {r > 0 && roundKind(r) === 'Lời mới' && <span className="tag new">Lời mới</span>}
                          <br />
                          <small>{isPaid ? `Trọn bài${dur ? ` · ${mmss(dur)}` : ''}` : `Nghe thử ${PREVIEW_SEC} giây`}</small>
                        </div>
                      </div>
                      <div className="bar"><i style={{width: playing === i ? `${progress * 100}%` : 0}} /></div>
                    </div>,
                  ];
                })}
                {runningRegen && (
                  <>
                    <div className="round-h">LƯỢT {roundCount + 1} <span>· {runningRegen.mode === 'lyrics' ? 'Lời mới' : 'Giữ lời, nhạc mới'}</span></div>
                    {[1, 2].map(k => (
                      <div key={k} className="take wait-take" aria-live="polite">
                        <div className="row">
                          <span className="pbtn" aria-hidden="true">♪</span>
                          <div>
                            <b>Bản {order.takes.length + k}</b>
                            <br />
                            <small>{runningRegen.stage === 'lyrics' ? 'Đang viết lời mới…' : 'Đang phổ nhạc, khoảng 1 đến 3 phút…'}</small>
                          </div>
                        </div>
                        <div className="bar"><i className="indeterminate" /></div>
                      </div>
                    ))}
                  </>
                )}
                {acoustic?.status === 'running' && (
                  <div className="take wait-take" aria-live="polite">
                    <div className="row">
                      <span className="pbtn" aria-hidden="true">♪</span>
                      <div><b>Bản acoustic</b><br /><small>Đang thu, khoảng 1 đến 3 phút…</small></div>
                    </div>
                    <div className="bar"><i className="indeterminate" /></div>
                  </div>
                )}
              </div>
              {openChat && (
                <div className="res-share v32">
                  <button className="btn primary sm" type="button" onClick={() => openChat({orderId: order.id, title: order.title ?? 'Bài hát của bạn'})}>
                    💬 Gửi vào trò chuyện
                  </button>
                  <span className="note" style={{color: '#cfc6dd', alignSelf: 'center', fontSize: 12.5}}>Người thân nghe ngay trong cửa sổ trò chuyện</span>
                </div>
              )}
              <div className="regen">
                {!isPaid ? (
                  <p>Chưa ưng? Sau khi mở khoá bạn có thêm <b>{MAX_REGENS} lượt tạo lại</b>, mỗi lượt 2 bản mới.</p>
                ) : (
                  <>
                    <p>
                      {runningRegen ? (
                        <>Đang tạo lượt {roundCount + 1} <Dots used={used} max={1 + order.regensMax} /><br />Bạn có thể đóng trang, bài xong sẽ hiện trong “Bài hát của bạn”.</>
                      ) : left ? (
                        <>Chưa ưng? Còn <b>{left} lượt tạo lại</b>, mỗi lượt 2 bản mới <Dots used={used} max={1 + order.regensMax} /></>
                      ) : (
                        <>Đã dùng hết {1 + order.regensMax} lượt tạo <Dots used={used} max={1 + order.regensMax} /></>
                      )}
                    </p>
                    <button
                      className="btn regen-btn"
                      disabled={!!runningRegen || !left}
                      aria-expanded={choosing}
                      onClick={() => {
                        setChoosing(c => !c);
                        setRegenError(null);
                      }}>
                      {runningRegen ? '↻ Đang tạo…' : '↻ Tạo lại'}
                    </button>
                  </>
                )}
              </div>
              {isPaid && choosing && !runningRegen && left > 0 && (
                <div className="choose" role="dialog" aria-label="Chọn cách tạo lại">
                  {order.ownLyrics ? (
                    <>
                      <h4>Tạo lại với lời của bạn</h4>
                      <p className="hint2">Giữ nguyên lời, phổ thành giai điệu và cách hát khác · dùng 1 trong {left} lượt còn lại · khoảng 1–3 phút</p>
                      <div className="opts" style={{gridTemplateColumns: '1fr'}}>
                        <button className="opt sel" aria-pressed>
                          <b>♫ Giữ lời, đổi giai điệu</b>
                          <small>Bài hát dùng lời bạn đã dán nên không có lựa chọn “Viết lời mới”.</small>
                        </button>
                      </div>
                    </>
                  ) : (
                  <>
                  <h4>Bạn muốn tạo lại thế nào?</h4>
                  <p className="hint2">Dùng 1 trong {left} lượt còn lại · không tính thêm tiền · khoảng 1–3 phút</p>
                  <div className="opts">
                    <button className={mode === 'music' ? 'opt sel' : 'opt'} aria-pressed={mode === 'music'} onClick={() => setMode('music')}>
                      <b>♫ Giữ lời, đổi giai điệu</b>
                      <small>Cùng lời bài hiện tại, phổ thành giai điệu và cách hát khác.</small>
                      <em>Hợp khi bạn ưng lời nhưng chưa ưng nhạc</em>
                    </button>
                    <button className={mode === 'lyrics' ? 'opt sel' : 'opt'} aria-pressed={mode === 'lyrics'} onClick={() => setMode('lyrics')}>
                      <b>✎ Viết lời mới</b>
                      <small>Viết lại lời từ câu chuyện bạn đã kể, rồi phổ nhạc mới.</small>
                      <em>Hợp khi muốn lời khác đi</em>
                    </button>
                  </div>
                  </>
                  )}
                  <div className="acts">
                    <button className="btn ghost sm" onClick={() => setChoosing(false)}>Huỷ</button>
                    <button className="btn primary sm" disabled={isRegenning} onClick={() => void regen()}>
                      {isRegenning ? 'Đang gửi…' : 'Tạo 2 bản mới'}
                    </button>
                  </div>
                </div>
              )}
              {regenError && <p className="err" role="alert">{regenError}</p>}
              {isPaid && failedRegen && !runningRegen && (
                <p className="err" role="alert">Lượt tạo lại vừa rồi chưa thành công nên không tính lượt. Bạn thử lại nhé.</p>
              )}
              {lockNotice && !isPaid && <p className="err" role="alert" style={{marginTop: 12}}>{lockNotice}</p>}
            </div>

            <div className={canFull ? 'lyrics' : 'lyrics locked'}>
              {showRounds && (
                <div className="ly-round">
                  <span>Lời của <b>{tracks[takeIdx]?.label ?? 'Bản 1'}</b> · lượt {roundOf(takeIdx) + 1}</span>
                  <span>{roundKind(roundOf(takeIdx)) === 'Lời mới' ? 'Lời mới' : 'Lời gốc'}</span>
                </div>
              )}
              {shownLyrics?.map((sec, si) => {
                const isLate = !canFull && firstChorus >= 0 && si > firstChorus;
                return (
                  <div key={si} aria-hidden={isLate || undefined}>
                    <div className="sec">{sec.name}</div>
                    {sec.lines.map((l, li) => <div key={li} className={isLate ? 'ln on late' : 'ln on'}>{l}</div>)}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="r-side">
            {isPaid ? (
              <div className="done-card">
                <p className="pk dark">ĐÃ MỞ KHOÁ</p>
                <h3 className="serif">Bài hát đã sẵn sàng để trao tặng 🎉</h3>
                <p className="sub">Gửi đường link này — người nhận nghe {tracks.length > 1 && <b>{tracks[takeIdx]?.label} </b>}trọn bài ngay trên Solsong, không cần cài đặt.</p>
                {paymentMessage && <p className="note" role="status">{paymentMessage}</p>}
                <div className="share">
                  <input id="shareUrl" readOnly value={shareUrl} aria-label="Đường link chia sẻ" onFocus={e => e.currentTarget.select()} />
                  <button className="btn primary sm" onClick={() => void copy()}>{copied ? 'Đã chép ✓' : 'Sao chép'}</button>
                </div>
                {shareUrl && (
                  <a className="btn ghost sm dark" href={shareUrl} target="_blank" rel="noreferrer" style={{marginTop: 8}}>
                    Xem trang nghe như người nhận ↗
                  </a>
                )}
                <div className="dlbox">
                  {order.dlPaid ? (
                    <>
                      <h4>Tải về chất lượng cao ✓</h4>
                      <p>Mỗi bản có file MP3 và WAV 44,1 kHz, gắn sẵn tên bài, ảnh bìa và lời bài hát, kèm file lời riêng.</p>
                      <div className="dl">
                        {!MOCK && !order.dlPaid && <fieldset className="payment-methods"><legend>Phương thức thanh toán</legend><label><input type="radio" name="download-payment-method" checked={bankCode === 'card'} onChange={() => setBankCode('card')} /><span>Thẻ ngân hàng / chọn trên VNPAY</span></label><label><input type="radio" name="download-payment-method" checked={bankCode === 'VNPAYQR'} onChange={() => setBankCode('VNPAYQR')} /><span>VNPAY-QR · quét mã tại cổng VNPAY</span></label></fieldset>}
                        {tracks.map(({take, label}, i) => (
                          <Fragment key={take.audioUrl + label}>
                            <a
                              className={i === takeIdx ? 'btn primary sm' : 'btn outline sm'}
                              href={mp3Url(take, i)}
                              download={`${fileName(title)} - ${label}.mp3`}>
                              ⬇ {label} · MP3
                            </a>
                            <button
                              className={i === takeIdx ? 'btn primary sm' : 'btn outline sm'}
                              disabled={!!making}
                              onClick={() => void saveWav(take, label, i)}>
                              {making === label ? 'Đang tạo WAV…' : `⬇ ${label} · WAV`}
                            </button>
                          </Fragment>
                        ))}
                        <button className="btn outline sm" onClick={saveLyrics}>⬇ Lời bài hát · TXT</button>
                      </div>
                      {dlError && <p className="err" role="alert">Chưa tải được: {dlError}</p>}
                    </>
                  ) : (
                    <div className="lock">
                      <div>
                        <b>Tải về chất lượng cao & file riêng</b>
                        <small>Hiện bạn nghe qua link chia sẻ. Mở khoá để tải WAV từng bản và lời bài hát.</small>
                      </div>
                      <button className="btn primary sm" disabled={isBuying} onClick={() => void buyDownload()}>
                        {isBuying ? 'Đang xác nhận…' : vnd(PRICES.download)}
                      </button>
                    </div>
                  )}
                </div>
                {order.karaokePaid ? (
                  <KaraokeBox order={order} />
                ) : (
                  <div className="dlbox">
                    <div className="lock">
                      <div>
                        <b>Karaoke</b>
                        <small>Video hát theo có chữ chạy, beat không lời và file lời có mốc cho bản đang gửi đi.</small>
                      </div>
                      <button className="btn primary sm" disabled={isBuyingKaraoke} onClick={() => void buyKaraoke()}>
                        {isBuyingKaraoke ? 'Đang xác nhận…' : vnd(PRICES.karaoke)}
                      </button>
                    </div>
                  </div>
                )}
                <SlideshowBox order={order} open={videoOpen} onBuy={() => onBuySlideshow(bankCode === 'VNPAYQR' ? bankCode : undefined)} />
                <SingVideoBox order={order} open={videoOpen} onBuy={() => onBuySing(bankCode === 'VNPAYQR' ? bankCode : undefined)} />
                {acoustic?.status === 'running' && <p className="note">Bản acoustic đang thu, xong sẽ hiện trong trình phát.</p>}
                {acoustic?.status === 'failed' && <p className="err" role="alert">Chưa thu được bản acoustic: {acoustic.error ?? 'lỗi không rõ'}</p>}
                {payError && <p className="err" role="alert">{payError}</p>}
              </div>
            ) : (
              <div className="paywall">
                <p className="pk dark">MỞ KHOÁ TRỌN GÓI</p>
                <h3>Giữ bài hát này mãi mãi</h3>
                <div className="price">{vnd(PRICES.song)}</div>
                <ul className="incl">
                  <li>Bài hát trọn vẹn (~2 phút), bản bạn đã chọn</li>
                  <li><b>{1 + MAX_REGENS} lượt tạo — tối đa {2 * (1 + MAX_REGENS)} bản</b> để chọn bản ưng nhất</li>
                  <li>Đường link chia sẻ riêng — nghe trực tiếp trên Solsong</li>
                </ul>
                <label className="upsell">
                  <input type="checkbox" checked={wantDownload} onChange={e => setWantDownload(e.target.checked)} />
                  <span>
                    <b>Tải về chất lượng cao & file riêng +{vnd(PRICES.download)}</b>
                    <br />
                    <span>File WAV chất lượng cao cho từng bản, kèm lời bài hát. Không chọn: chỉ nghe qua link chia sẻ.</span>
                  </span>
                </label>
                <label className="upsell">
                  <input type="checkbox" checked={wantAcoustic} onChange={e => setWantAcoustic(e.target.checked)} />
                  <span>
                    <b>Thêm bản acoustic +{vnd(PRICES.acoustic)}</b>
                    <br />
                    <span>Cùng lời, phối guitar/piano mộc</span>
                  </span>
                </label>
                <label className="upsell">
                  <input type="checkbox" checked={wantKaraoke} onChange={e => setWantKaraoke(e.target.checked)} />
                  <span>
                    <b>Thêm karaoke +{vnd(PRICES.karaoke)}</b>
                    <br />
                    <span>Video hát theo có chữ chạy, beat không lời, file lời có mốc (LRC/SRT)</span>
                  </span>
                </label>
                {videoOpen ? (
                  <>
                    <label className="upsell">
                      <input type="checkbox" checked={wantSlideshow} onChange={e => setWantSlideshow(e.target.checked)} />
                      <span>
                        <b>Thêm video ảnh kỷ niệm +{vnd(PRICES.slideshow)}</b>
                        <br />
                        <span>Tải tới 30 ảnh của hai người, Solsong dựng thành video chạy theo bài hát, lời hiện đúng lúc hát. Gửi Zalo, TikTok, Facebook.</span>
                      </span>
                    </label>
                    <label className="upsell">
                      <input type="checkbox" checked={wantSing} onChange={e => setWantSing(e.target.checked)} />
                      <span>
                        <b>Thêm video bạn hát +{vnd(PRICES.sing)}</b>
                        <br />
                        <span>Tải một ảnh chân dung, Solsong quay video người trong ảnh hát bài này trong phòng thu. Tối đa 2 phút.</span>
                      </span>
                    </label>
                  </>
                ) : (
                  VIDEO_SOON.map(([name, about]) => (
                    <div key={name} className="upsell soon">
                      <i aria-hidden="true">🎬</i>
                      <span>
                        <b>{name} <em className="soontag">Sắp ra mắt</em></b>
                        <br />
                        <span>{about}</span>
                      </span>
                    </div>
                  ))
                )}
                <fieldset className="payment-methods">
                  <legend>Phương thức thanh toán</legend>
                  <label>
                    <input type="radio" name="payment-method" checked={bankCode === 'VNPAYQR'} onChange={() => setBankCode('VNPAYQR')} />
                    <span><b>VNPAY-QR</b> · Quét mã QR trên cổng VNPAY <em className="tag">Khuyên dùng</em></span>
                  </label>
                  <label>
                    <input type="radio" name="payment-method" checked={bankCode === 'card'} onChange={() => setBankCode('card')} />
                    <span>Thẻ ngân hàng / ATM nội địa qua VNPAY</span>
                  </label>
                </fieldset>
                <button className="btn primary big wide" disabled={isPaying || (!MOCK && !paymentEnabled && !paymentPaused)} onClick={openCheckout}>
                  {isPaying ? (paymentSimulated ? 'Đang mở khoá…' : 'Đang chuyển đến VNPAY…') : MOCK || paymentSimulated ? `Thanh toán ${vnd(total)} (giả lập)` : bankCode === 'VNPAYQR' ? `Thanh toán VNPAY-QR · ${vnd(total)}` : `Tiếp tục thanh toán ${vnd(total)}`}
                </button>
                {!MOCK && !paymentEnabled && !paymentPaused && <p className="note" role="status">Thanh toán VNPAY TEST chưa sẵn sàng. Vui lòng thử lại sau khi cấu hình hoàn tất.</p>}
                {!MOCK && paymentSimulated && <p className="note" role="status">Bản thử: bấm là mở khoá, không trừ tiền.</p>}
                {paymentMessage && <p className="note" role="status">{paymentMessage}</p>}
                <p className="note">{MOCK ? 'Chế độ mock: lựa chọn bên dưới chỉ dùng để xem giao diện, không gửi giao dịch.' : paymentSimulated ? 'Lựa chọn phương thức chỉ để xem giao diện, không chuyển sang VNPAY.' : 'Số tiền và thời hạn thanh toán sẽ hiển thị trên trang VNPAY. Sản phẩm chỉ mở khoá sau khi máy chủ xác nhận giao dịch.'}</p>
                <p className="note" style={{margin: '8px 0 0', fontSize: 12.5, textAlign: 'center'}}>
                  {user ? `Bài hát sẽ được lưu vào tài khoản ${user.email}.` : 'Bạn sẽ đăng nhập bằng email ở bước này để bài hát được lưu vào tài khoản.'}
                </p>
                <div className="trust"><span>🔒 Thanh toán qua VNPAY</span><span>✓ 3 lần tạo nhạc</span></div>
                {payError && <p className="err" role="alert">{payError}</p>}
              </div>
            )}
          </div>
        </div>

        <div className="r-again stack">
          <button className="btn primary" onClick={onAlbum}>Tạo album từ bài hát này</button>
          <small>Gom các bài đã tạo thành album có ảnh người ấy và video</small>
          <button className="btn ghost" onClick={onNew}>Tạo bài hát khác</button>
        </div>
      </section>
      {checkoutOpen && !isPaid && (
        <div className="checkout-backdrop" role="dialog" aria-modal="true" aria-label="Cửa sổ thanh toán VNPAY" onClick={() => !isPaying && setCheckoutOpen(false)}>
          <div className="checkout-modal" onClick={e => e.stopPropagation()}>
            <div className="checkout-head">
              <div>
                <p className="pk dark" style={{margin: 0}}>CỔNG THANH TOÁN VNPAY</p>
                <h3 style={{margin: '4px 0 0'}}>Xác nhận thanh toán</h3>
              </div>
              <button className="btn ghost sm dark" aria-label="Đóng" disabled={isPaying} onClick={() => setCheckoutOpen(false)}>✕</button>
            </div>
            <div className="checkout-summary">
              <div><span>Mã đơn hàng</span><b>{qrAttempt?.txnRef ?? order.id}</b></div>
              <div><span>Sản phẩm</span><b>Bài hát trọn gói{wantDownload ? ' + WAV' : ''}{wantAcoustic ? ' + Acoustic' : ''}</b></div>
              <div><span>Thời hạn giao dịch</span><b>{remainingSec !== null ? (qrExpired ? 'Đã hết hạn' : `${mmss(remainingSec)}`) : '15 phút tại cổng VNPAY'}</b></div>
              <div><span>Trạng thái</span><b className="status-pill">{qrExpired ? 'Giao dịch đã hết hạn' : qrAttempt ? 'Đang chờ thanh toán VNPAY' : paymentMessage ? 'Đang chờ xác nhận VNPAY' : 'Sẵn sàng thanh toán'}</b></div>
              <div className="checkout-total"><span>Tổng số tiền</span><b>{vnd(qrAttempt?.amountVnd ?? total)}</b></div>
            </div>
            {bankCode === 'VNPAYQR' && (
              <div className="qr-box">
                {isPaying && !qrDataUrl && <p className="note">Đang tạo mã VNPAY-QR chính thức…</p>}
                {qrDataUrl && !qrExpired && (
                  <>
                    <img src={qrDataUrl} alt="Mã VNPAY-QR thanh toán" width={220} height={220} />
                    <p className="note" style={{margin: '8px 0 0'}}>Mở ứng dụng Ngân hàng hoặc Ví VNPAY để quét mã thanh toán.</p>
                  </>
                )}
                {qrExpired && (
                  <button className="btn primary sm" disabled={isPaying} onClick={() => void pay(true)}>Tạo mã QR mới</button>
                )}
              </div>
            )}
            <fieldset className="payment-methods">
              <legend>Phương thức</legend>
              <label>
                <input type="radio" name="modal-payment-method" checked={bankCode === 'VNPAYQR'} onChange={() => setBankCode('VNPAYQR')} />
                <span><b>VNPAY-QR</b> · Hiển thị mã QR trực tiếp từ VNPAY</span>
              </label>
              <label>
                <input type="radio" name="modal-payment-method" checked={bankCode === 'card'} onChange={() => { setBankCode('card'); setQrAttempt(null); }} />
                <span>Thẻ ngân hàng / ATM nội địa qua VNPAY</span>
              </label>
            </fieldset>
            {paymentMessage && <p className="note" role="status" style={{marginBottom: 10}}>{paymentMessage}</p>}
            {payError && <p className="err" role="alert" style={{marginBottom: 10}}>{payError}</p>}
            {qrAttempt?.paymentUrl && bankCode === 'VNPAYQR' ? (
              <a className="btn ghost sm dark wide" href={qrAttempt.paymentUrl} style={{display: 'block', textAlign: 'center'}}>
                Hoặc mở trang thanh toán VNPAY ↗
              </a>
            ) : (
              <button className="btn primary big wide" disabled={isPaying || (!MOCK && !paymentEnabled)} onClick={() => void pay(false)}>
                {isPaying ? 'Đang kết nối VNPAY…' : bankCode === 'VNPAYQR' ? `Tạo mã VNPAY-QR (${vnd(total)})` : `Chuyển đến cổng thẻ VNPAY (${vnd(total)}) ↗`}
              </button>
            )}
            <p className="note" style={{marginTop: 10, textAlign: 'center'}}>Sản phẩm tự động mở khoá ngay khi máy chủ xác nhận IPN từ VNPAY.</p>
          </div>
        </div>
      )}
    </StudioShell>
  );
}

/** Cham tron: so luot tao da dung tren tong so luot cua goi. */
function Dots({used, max}: {used: number; max: number}) {
  return (
    <span className="dots" aria-label={`Đã dùng ${used}/${max} lượt`}>
      {Array.from({length: max}, (_, i) => <i key={i} className={i < used ? 'used' : ''} />)}
    </span>
  );
}
