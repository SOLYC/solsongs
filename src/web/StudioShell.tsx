// Khung chung cho cac man ben trong (bang hoi, cho, ket qua, album), dung theo ref/solsongs-v1.8.html.
// Xuong MV da an khoi thanh tab tu v1.8; link cu (?studio=1, ?mv=) van mo duoc.
// Chu "Sol Songs" (.wm, .wtag) dung chung CSS voi trang chu trong home.css.
import {createContext, useContext, useEffect, useId, useState, type ReactNode} from 'react';
import './studio.css';
import {LegalStrip} from './Solyc';
import './v32.css';
import {avatarStyle, initials, useAccount} from './account';

/** Cot song am: 11 vach tren (mat troi) va bong phan chieu ben duoi. */
const BARS: [number, number][] = [
  [108.6, 148.1], [85.6, 157.7], [73.3, 162.9], [65.8, 166.1], [61.6, 167.8], [60.3, 168.4],
  [61.6, 167.8], [65.8, 166.1], [73.3, 162.9], [85.6, 157.7], [108.6, 148.1],
];

const TOAST_MS = 3200;

/** Logo song am. `barClass` gan class cho tung vach ('b' = tren, 'r' = bong) de tao hieu ung tien trinh. */
export function WaveMark({width, height, barClass, className = 'lmark'}: {
  width: number;
  height: number;
  className?: string;
  barClass?: (kind: 'b' | 'r', i: number) => string;
}) {
  const gid = useId();
  const x = (i: number) => 27.5 + i * 14.5;
  return (
    <svg className={className} xmlns="http://www.w3.org/2000/svg" viewBox="14 46 172 132" width={width} height={height} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="54" x2="0" y2="132" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFC63D" />
          <stop offset="1" stopColor="#F0506E" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${gid})`} strokeWidth="9.5" strokeLinecap="round">
        {BARS.map(([top], i) => <line key={i} x1={x(i)} y1={top} x2={x(i)} y2="131" className={barClass?.('b', i)} data-i={i} />)}
      </g>
      <g stroke="#7A5AF8" strokeOpacity=".55" strokeWidth="9.5" strokeLinecap="round">
        {BARS.map(([, bottom], i) => <line key={i} x1={x(i)} y1="141" x2={x(i)} y2={bottom} className={barClass?.('r', i)} data-i={i} />)}
      </g>
    </svg>
  );
}

/** Mo trang "Bai hat cua ban" tu tab "Bai hat" (App cung cap, de khong phai truyen qua tung man). */
export const SongsNav = createContext<(() => void) | null>(null);

export function StudioShell({onHome, onBack, tab = 'song', onSong, onAlbum, wide, children}: {
  onHome: () => void;
  /** Co thi hien nut mui ten quay lai o goc trai. */
  onBack?: () => void;
  /** Tab dang mo. 'mv' la Xuong MV cu (khong con tab rieng). */
  tab?: 'song' | 'album' | 'mv';
  /** Bam tab "Bài hát" (khi dang o Album hoac Xuong MV). */
  onSong?: () => void;
  /** Bam tab "Album". */
  onAlbum?: () => void;
  /** Khung rong cho Album (v1.8: .shell.wide). */
  wide?: boolean;
  children: ReactNode;
}) {
  const [toast, setToast] = useState<string | null>(null);
  const openSongs = useContext(SongsNav);
  const acct = useAccount();
  const u = acct.user;
  const onSongTab = openSongs ?? (tab === 'song' ? undefined : onSong);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  return (
    <div className="studio">
      <div className={wide ? 'shell wide' : 'shell'}>
        <header className="s-nav">
          <div className="s-navin">
            {onBack && <button className="back" aria-label="Quay lại" onClick={onBack}>←</button>}
            <a
              className="brand"
              href="/"
              title="Về trang chủ"
              onClick={e => {
                e.preventDefault();
                onHome();
              }}>
              <WaveMark width={40} height={31} />
              <span className="wm">Sol Songs</span>
              <span className="wtag">Sound you can see</span>
            </a>
            <nav className="tabs" aria-label="Các khu vực">
              <button onClick={onHome}>Trang chủ</button>
              <button
                className={tab === 'song' || tab === 'mv' ? 'on' : undefined}
                aria-current={tab === 'song' ? 'page' : undefined}
                onClick={onSongTab}>
                Bài hát
              </button>
              <button
                className={tab === 'album' ? 'on' : undefined}
                aria-current={tab === 'album' ? 'page' : undefined}
                onClick={tab === 'album' ? undefined : onAlbum ?? (() => setToast('Tạo bài hát xong rồi gom vào album.'))}>
                Album
              </button>
              {acct.openChat && (
                <button onClick={() => acct.openChat!()}>
                  Trò chuyện{acct.unread > 0 && <span className="bd">{Math.min(99, acct.unread)}</span>}
                </button>
              )}
              <button onClick={() => location.assign('/huong-dan.html')}>Hướng dẫn</button>
            </nav>
            <button
              type="button"
              className="acct v32"
              title={u ? `Tài khoản · ${u.email}` : 'Đăng nhập'}
              onClick={() => (u ? acct.openAccount() : acct.openGate({kind: 'acct', then: acct.openAccount}))}>
              {u ? (
                <>
                  <span className="av s" style={avatarStyle(u.email)}>{initials(u.name)}</span>
                  <span>{u.name.split(' ').slice(-1)[0]}</span>
                </>
              ) : (
                <span>Đăng nhập</span>
              )}
            </button>
          </div>
        </header>
        {toast && <p className="s-toast" role="status">{toast}</p>}
        {children}
        <LegalStrip />
      </div>
    </div>
  );
}
