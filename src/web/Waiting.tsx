// Man cho: song am nhay, cau ky niem cua khach luan phien, MV mau (ref/solsongs-v3.5-full.html). Khong tai duoc video hoac loi thi hien danh sach agent.
import {useEffect, useRef, useState} from 'react';
import {AGENTS, WRITERS, type OrderView} from '../shared/catalog';
import {StudioShell, WaveMark} from './StudioShell';

const ROTATE_MS = 3600;
const FADE_MS = 350;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Luan phien tung cau trong `lines`, mo dan khi doi cau. */
function useRotating(lines: string[]) {
  const [idx, setIdx] = useState(0);
  const [isVisible, setIsVisible] = useState(true);
  useEffect(() => {
    if (lines.length < 2) return;
    let swap = 0;
    const timer = window.setInterval(() => {
      setIsVisible(false);
      swap = window.setTimeout(() => {
        setIdx(i => i + 1);
        setIsVisible(true);
      }, FADE_MS);
    }, ROTATE_MS);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(swap);
    };
  }, [lines.length]);
  return {line: lines.length ? lines[idx % lines.length] : '', isVisible};
}

const SAMPLE_MV = '/home/mv-mau.mp4';

/** Tai ca file roi phat tu blob: may chu tinh khong tra Range nen Safari khong phat thang tu link. null = dang tai, '' = hong. */
function useSampleMv(isOn: boolean) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!isOn) return;
    const stop = new AbortController();
    let url = '';
    fetch(SAMPLE_MV, {signal: stop.signal})
      .then(r => {
        if (!r.ok || !/^video\//.test(r.headers.get('Content-Type') ?? '')) throw new Error(String(r.status));
        return r.blob();
      })
      .then(b => {
        if (stop.signal.aborted) return;
        url = URL.createObjectURL(b);
        setSrc(url);
      })
      .catch(() => {
        if (!stop.signal.aborted) setSrc('');
      });
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [isOn]);
  return src;
}

function SampleMv({src, status, isDone, onError}: {src: string | null; status: string; isDone: boolean; onError: () => void}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = useState(true);
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
    if (!v.muted) void v.play().catch(() => {});
  };
  return (
    <div className={isDone ? 'mvbox out' : 'mvbox'}>
      {src && <video ref={ref} src={src} muted autoPlay loop playsInline onError={onError} aria-label="MV mẫu do Solsong thực hiện" />}
      {src && <button className="mvsnd" type="button" onClick={toggle}>{isMuted ? '🔇 Bật tiếng' : '🔊 Tắt tiếng'}</button>}
      <span className="mvtag">MV mẫu · Solsong</span>
      <div className="mvcap"><i className="mvspin" /><span aria-live="polite">{status}</span></div>
    </div>
  );
}

export function Waiting({order, story, isDone = false, onRetry, onHome, onAlbum}: {
  order: OrderView | null;
  /** Ky niem va net tinh cach khach vua ke (rong neu tai lai trang). */
  story: string;
  /** Bai vua xong: video mo dan truoc khi sang man ket qua. */
  isDone?: boolean;
  onRetry: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  // Loi khach dan: khong co buoc viet va soat loi
  // "Giong cua toi": them buoc doi giong
  const agents = AGENTS.filter(a => (!order?.ownLyrics || (a.key !== 'lyricist' && a.key !== 'critic')) && (order?.myVoice || a.key !== 'voice'));
  const active = order ? agents.findIndex(a => a.key === order.stage) : 0;
  const isFailed = order?.status === 'failed';
  const lines = story.split(/[.!?\n]+/).map(s => s.trim()).filter(s => s.length > 8);
  const {line, isVisible} = useRotating(lines);

  const describe = (key: string, fallback: string) => {
    if (!order) return fallback;
    if (key === 'brief' && order.ownLyrics) return 'Đọc lời của bạn, chia đoạn để phổ nhạc';
    if (key === 'critic' && order.stage === 'critic' && order.round > 1) return `${fallback} · đang sửa lời lần ${order.round}`;
    return fallback;
  };

  const src = useSampleMv(!isFailed);
  const [isBroken, setIsBroken] = useState(false);
  const hasMv = !isFailed && !isBroken && src !== '';
  const now = agents[Math.max(0, active)];
  const status = isDone ? 'Hoàn tất · bài hát đã sẵn sàng' : `${now.label} · ${describe(now.key, now.description)}`;

  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum}>
      <section className={hasMv ? 'step wait on has-mv' : 'step wait on'}>
        <div className="w-wrap">
          <div className="w-eq" aria-hidden="true">
            <WaveMark width={130} height={100} barClass={kind => (isFailed ? '' : kind)} />
          </div>
          <p className="ch light">{isFailed ? 'CHƯA XONG' : 'ĐANG SÁNG TÁC'}</p>
          <h1 className="q">{isFailed ? 'Chưa tạo được bài hát' : order && !order.recipient ? <>“<span>{order.title ?? 'Lời của bạn'}</span>” đang thành bài hát</> : <>Bài hát cho <span>{order?.recipient ?? '…'}</span></>}</h1>
          <p className="sub">
            {isFailed
              ? 'Có lỗi trong lúc tạo bài. Bạn có thể sửa thông tin và thử lại.'
              : order?.ownLyrics
                ? order.myVoice
                  ? 'Các AI agent đang phổ nhạc, thu âm rồi chuyển sang giọng của bạn. Thường mất 3 đến 5 phút, cứ giữ trang này mở.'
                  : 'Các AI agent đang phổ nhạc và thu âm lời của bạn. Thường mất 1 đến 3 phút, cứ giữ trang này mở.'
                : 'Các AI agent đang viết lời, chấm vần và thu âm. Thường mất 1 đến 3 phút, cứ giữ trang này mở.'}
          </p>
          {!isFailed && <p className="w-mem" aria-live="polite" style={{opacity: isVisible ? 1 : 0}}>{line && `“${cut(line, 110)}”`}</p>}
          {hasMv && <SampleMv src={src} status={status} isDone={isDone} onError={() => setIsBroken(true)} />}
          {!hasMv && <div className="agents">
            <ul>
              {agents.map((a, i) => (
                <li key={a.key}>
                  <span className={`st${i < active ? ' ok' : i === active ? (isFailed ? ' err' : ' run') : ''}`} />
                  <div>
                    <div className="nm">{a.label}</div>
                    <div className="ds">{describe(a.key, a.description)}</div>
                  </div>
                  <span className="tm" />
                </li>
              ))}
            </ul>
          </div>}
          {isFailed && (
            <>
              <p className="err" role="alert">{order?.error ?? 'Lỗi không xác định.'}</p>
              <p className="w-retry"><button className="btn ghost" onClick={onRetry}>← Sửa thông tin</button></p>
            </>
          )}
        </div>
      </section>
    </StudioShell>
  );
}
