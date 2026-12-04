// Man ket qua, dung theo ref/solsongs-v1.8.html: trinh phat va loi ben trai; ben phai la mo khoa
// (kem goi tai ve WAV + loi bai, ban acoustic), sau khi mo khoa la link chia se, trang nghe va goi tai ve. Thanh toan van gia lap.
import {useEffect, useState} from 'react';
import {PRICES, WRITERS, type OrderView, type Take} from '../shared/catalog';
import {MOCK} from './api';
import {StudioShell} from './StudioShell';
import {saveBlob, toWav} from './wav';

const PREVIEW_SEC = 40;
const FADE_SEC = 2;

/** Nhung gi khach chon khi thanh toan. */
export type Purchase = {chosen: number; download: boolean; acoustic: boolean};

export const shareUrlOf = (code: string) => `${location.origin}/s/${code}${MOCK ? '?mock=1' : ''}`;
const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim();

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Diem bat dau nghe thu. Chua co moc dieu khuc tu Suno nen lay khoang 1/4 bai. */
const previewStart = (dur: number) => Math.max(0, Math.min(dur * 0.25, dur - PREVIEW_SEC));

export function Result({order, onPay, onBuyDownload, payError, onNew, onHome, onAlbum}: {
  order: OrderView;
  onPay: (p: Purchase) => Promise<void>;
  onBuyDownload: () => Promise<void>;
  payError: string | null;
  onNew: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const isPaid = order.unlocked;
  const [takeIdx, setTakeIdx] = useState(order.chosen ?? 0);
  const [playing, setPlaying] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [isPaying, setIsPaying] = useState(false);
  const [wantDownload, setWantDownload] = useState(false);
  const [wantAcoustic, setWantAcoustic] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isBuying, setIsBuying] = useState(false);
  const [making, setMaking] = useState<string | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const acoustic = order.acoustic;
  // Ban acoustic (neu da thu xong) dung sau 2 ban chinh, chi phat/tai, khong dung lam nen MV
  const tracks: {take: Take; label: string}[] = [
    ...order.takes.map((take, i) => ({take, label: `Bản ${i + 1}`})),
    ...(acoustic?.take ? [{take: acoustic.take, label: 'Bản acoustic'}] : []),
  ];

  // Suno khong tra do dai bai: doc tu file mp3
  const [measured, setMeasured] = useState<Record<string, number>>({});
  useEffect(() => {
    for (const {take} of tracks) {
      if (measured[take.audioUrl] || take.durationSec) continue;
      const a = new Audio();
      a.preload = 'metadata';
      a.onloadedmetadata = () => setMeasured(m => ({...m, [take.audioUrl]: a.duration}));
      a.src = take.audioUrl;
    }
  }, [tracks.length, measured]);
  const durationOf = (t: Take) => measured[t.audioUrl] ?? t.durationSec ?? null;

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

  /** Chua mo khoa: phat 40 giay co mo dan dau cuoi. Da mo khoa: phat tron bai. */
  const play = (i: number) => {
    if (playing === i) {
      stop();
      return;
    }
    stop();
    const el = new Audio(tracks[i].take.audioUrl);
    const isFull = isPaid;
    let start = 0;
    let len = 0;
    el.onloadedmetadata = () => {
      const dur = el.duration || 0;
      start = isFull ? 0 : previewStart(dur);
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

  const total = PRICES.song + (wantDownload ? PRICES.download : 0) + (wantAcoustic ? PRICES.acoustic : 0);
  const pay = async () => {
    stop();
    setIsPaying(true);
    try {
      await onPay({chosen: Math.min(takeIdx, order.takes.length - 1), download: wantDownload, acoustic: wantAcoustic});
    } finally {
      setIsPaying(false);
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
      await onBuyDownload();
    } finally {
      setIsBuying(false);
    }
  };
  const title = order.title ?? 'Bài hát của bạn';
  /** Goi tai ve: giai ma file nhac thanh WAV ngay tren trinh duyet. */
  const saveWav = async (take: Take, label: string) => {
    setMaking(label);
    setDlError(null);
    try {
      saveBlob(await toWav(take.audioUrl), `${fileName(title)} - ${label.toLowerCase()} (WAV).wav`);
    } catch (e) {
      setDlError(e instanceof Error ? e.message : String(e));
    } finally {
      setMaking(null);
    }
  };
  const saveLyrics = () => {
    const txt = `${title}\nDành tặng ${order.recipient}\n\n${(order.lyrics ?? []).map(s => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n')}\n`;
    saveBlob(new Blob([txt], {type: 'text/plain;charset=utf-8'}), `${fileName(title)} - loi bai hat.txt`);
  };

  // Khi chua mo khoa: chi hien ro tu dau den het dieu khuc dau tien
  const firstChorus = order.lyrics?.findIndex(s => s.kind === 'chorus') ?? -1;
  const review = [
    `Lời: ${WRITERS[order.writer].label}`,
    `${order.round} lần viết`,
    ...(order.critic ? [`Điểm lời ${order.critic.score}/100`, ...order.critic.issues.map(x => `Lỗi: ${x}`), ...order.critic.notes.map(x => `Gợi ý: ${x}`)] : []),
  ];
  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum}>
      <section className="step on" data-step="result">
        <div className="r-hero">
          <div className="res-head">
            <span className="badge dark">Mã bài {order.id.slice(-6).toUpperCase()}</span>
            <span className="badge">{isPaid ? '✓ Bản đầy đủ đã mở khoá' : '🎁 Bản nghe thử miễn phí · 40 giây'}</span>
            <h1 className="q">Bài hát của bạn đã sẵn sàng.</h1>
            <p className="sub">{isPaid ? 'Cảm ơn bạn! Đây là bài hát trọn vẹn.' : `Nghe thử ${order.takes.length} bản và chọn bản bạn thích nhất.`}</p>
          </div>
        </div>

        <div className="r-grid">
          <div className="r-main">
            <div className="player">
              <p className="pk">♪ BÀI HÁT CỦA BẠN</p>
              <h3>{order.title ?? 'Bài hát của bạn'}</h3>
              <div className="for">Dành tặng {order.recipient}{order.sender ? ` · từ ${order.sender}` : ''}</div>
              <div className="takes">
                {tracks.map(({take, label}, i) => {
                  const dur = durationOf(take);
                  return (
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
                          <br />
                          <small>{isPaid ? `Trọn bài${dur ? ` · ${mmss(dur)}` : ''}` : `Nghe thử ${PREVIEW_SEC} giây`}</small>
                        </div>
                      </div>
                      <div className="bar"><i style={{width: playing === i ? `${progress * 100}%` : 0}} /></div>
                    </div>
                  );
                })}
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
            </div>

            <div className={isPaid ? 'lyrics' : 'lyrics locked'}>
              {order.lyrics?.map((sec, si) => {
                const isLate = !isPaid && firstChorus >= 0 && si > firstChorus;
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
                <p className="sub">Gửi đường link này — người nhận nghe trọn bài ngay trên Sol Songs, không cần cài đặt.</p>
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
                      <p>File WAV 44,1 kHz cho từng bản và lời bài hát, tải riêng từng file.</p>
                      <div className="dl">
                        {tracks.map(({take, label}, i) => (
                          <button
                            key={take.audioUrl + label}
                            className={i === takeIdx ? 'btn primary sm' : 'btn outline sm'}
                            disabled={!!making}
                            onClick={() => void saveWav(take, label)}>
                            {making === label ? 'Đang tạo WAV…' : `⬇ ${label} · WAV`}
                          </button>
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
                  <li>Đường link chia sẻ riêng — nghe trực tiếp trên Sol Songs</li>
                  <li>Chỉnh sửa miễn phí nếu chưa ưng</li>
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
                <button className="btn primary big wide" disabled={isPaying} onClick={() => void pay()}>
                  {isPaying ? 'Đang xác nhận thanh toán…' : `Thanh toán ${vnd(total)} (giả lập)`}
                </button>
                <div className="trust"><span>🔒 VietQR mọi ngân hàng</span><span>↺ Sửa miễn phí</span><span>✓ Hoàn tiền</span></div>
                {payError && <p className="err" role="alert">{payError}</p>}
              </div>
            )}
          </div>
        </div>

        <details className="studio-panel">
          <summary>Xem các agent đã làm gì (chế độ thử nghiệm)</summary>
          <div className="kv">{review.map(x => <span key={x}>{x}</span>)}</div>
        </details>
        <p className="r-again"><button className="btn ghost" onClick={onNew}>Tạo bài hát khác</button></p>
      </section>
    </StudioShell>
  );
}
