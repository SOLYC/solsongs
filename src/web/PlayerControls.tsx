// Thanh tua + nut dieu khien kieu app nghe nhac cho trang nguoi nhan (/s, /a). Mockup: mockups/player-playlist.html
import {useRef, useState, type ReactNode} from 'react';

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

const stroke = {fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round'} as const;

export const Icon = {
  play: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>
  ),
  pause: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" /></svg>
  ),
  prev: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h2.2v14H6zM20 5.5v13L9.5 12z" /></svg>
  ),
  next: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.8 5H18v14h-2.2zM4 5.5v13L14.5 12z" /></svg>
  ),
  shuffle: (
    <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true"><path d="M16 3h5v5" /><path d="M4 20L21 3" /><path d="M21 16v5h-5" /><path d="M15 15l6 6" /><path d="M4 4l5 5" /></svg>
  ),
  repeat: (
    <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true"><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></svg>
  ),
  back10: (
    <svg viewBox="0 0 24 24" {...stroke} strokeWidth={1.8} aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />
      <text x="12" y="15.5" fontSize="7" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text>
    </svg>
  ),
  fwd10: (
    <svg viewBox="0 0 24 24" {...stroke} strokeWidth={1.8} aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" />
      <text x="12" y="15.5" fontSize="7" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">10</text>
    </svg>
  ),
  share: (
    <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7" /><path d="M16 6l-4-4-4 4" /><path d="M12 2v13" /></svg>
  ),
  download: (
    <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M5 21h14" /></svg>
  ),
};

/** Thanh tua: keo bang tay/chuot, chi goi onSeek khi tha tay. */
export function Seek({t, dur, onSeek}: {t: number; dur: number; onSeek: (sec: number) => void}) {
  const el = useRef<HTMLDivElement>(null);
  const [drag, setDragState] = useState<number | null>(null);
  // Ref de pointerup thay ngay vi tri vua bam (an-tha nhanh truoc khi React ve lai)
  const dragRef = useRef<number | null>(null);
  const setDrag = (v: number | null) => {
    dragRef.current = v;
    setDragState(v);
  };
  const at = (x: number) => {
    const r = el.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (x - r.left) / r.width)) * dur;
  };
  const shown = drag ?? t;
  const p = dur ? Math.min(100, (shown / dur) * 100) : 0;
  return (
    <div className="pl-seek">
      <div
        ref={el}
        className={drag !== null ? 'track drag' : 'track'}
        role="slider"
        tabIndex={0}
        aria-label="Tua bài hát"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${mmss(shown)} / ${mmss(dur)}`}
        onKeyDown={e => {
          if (!dur) return;
          if (e.key === 'ArrowRight') onSeek(Math.min(dur, t + 5));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, t - 5));
        }}
        onPointerDown={e => {
          if (!dur) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* khong bat duoc con tro: van tua binh thuong */
          }
          setDrag(at(e.clientX));
        }}
        onPointerMove={e => {
          if (dragRef.current !== null) setDrag(at(e.clientX));
        }}
        onPointerUp={e => {
          if (dragRef.current === null) return;
          setDrag(null);
          onSeek(at(e.clientX));
        }}
        onPointerCancel={() => setDrag(null)}>
        <div className="fill" style={{width: `${p}%`}} />
        <div className="knob" style={{left: `${p}%`}} />
      </div>
      <div className="times">
        <span>{mmss(shown)}</span>
        <span>{dur ? mmss(dur) : '–:––'}</span>
      </div>
    </div>
  );
}

export function IconBtn({label, on, onClick, disabled, children, big}: {label: string; on?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; big?: boolean}) {
  const cls = ['pl-ico', on && 'on', big && 'skip'].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} title={label} aria-label={label} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

export function PlayBtn({playing, onClick, disabled}: {playing: boolean; onClick: () => void; disabled?: boolean}) {
  return (
    <button type="button" className="pl-play" aria-label={playing ? 'Dừng' : 'Phát'} disabled={disabled} onClick={onClick}>
      {playing ? Icon.pause : Icon.play}
    </button>
  );
}

/** Lap lai: 0 tat, 1 lap ca danh sach, 2 lap 1 bai. */
export function RepeatBtn({mode, onClick, label}: {mode: number; onClick: () => void; label: string}) {
  return (
    <button type="button" className={mode ? 'pl-ico on' : 'pl-ico'} title={label} aria-label={label} onClick={onClick}>
      {Icon.repeat}
      {mode === 2 && <span className="one">1</span>}
    </button>
  );
}

/** Chia se link trang hien tai: hop chia se cua dien thoai, khong co thi chep link. */
export async function shareLink(title: string): Promise<'shared' | 'copied' | 'none'> {
  const url = location.href.replace(/[?#].*$/, '');
  try {
    if (navigator.share) {
      await navigator.share({title, url});
      return 'shared';
    }
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'none';
  }
}

/** Man hinh khoa dien thoai: ten bai, anh bia, nut dieu khien. */
export function mediaSession(
  meta: {title: string; artist: string; album?: string; cover?: string | null} | null,
  h: Partial<Record<'play' | 'pause' | 'previoustrack' | 'nexttrack' | 'seekbackward' | 'seekforward', () => void>> & {seekto?: (sec: number) => void},
) {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
  if (!ms) return;
  try {
    ms.metadata = meta
      ? new MediaMetadata({
          title: meta.title,
          artist: meta.artist,
          album: meta.album ?? 'Sol Songs',
          artwork: meta.cover ? [{src: new URL(meta.cover, location.href).href, sizes: '512x512', type: 'image/jpeg'}] : [],
        })
      : null;
    for (const k of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward'] as const) {
      ms.setActionHandler(k, h[k] ?? null);
    }
    ms.setActionHandler('seekto', h.seekto ? d => d.seekTime != null && h.seekto!(d.seekTime) : null);
  } catch {
    /* trinh duyet khong ho tro 1 so nut */
  }
}
