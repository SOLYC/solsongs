// Trang nghe cho nguoi nhan (/s/<code>), theo hop thoai "Trang nghe" cua ref/solsongs-v1.8.html, lam thanh trang rieng
// de link mo duoc o moi thiet bi. Phat tron bai, loi sang theo cau dang hat.
import {useEffect, useRef, useState} from 'react';
import type {LyricTiming, ShareView} from '../shared/album';
import {getShare, getTiming} from './api';
import './studio.css';

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function Listen({code, onCreate}: {code: string; onCreate: () => void}) {
  const [song, setSong] = useState<ShareView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timing, setTiming] = useState<LyricTiming | null>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    getShare(code)
      .then(s => {
        setSong(s);
        document.title = `${s.title} · Sol Songs`;
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, [code]);

  // Moc loi theo do dai file nhac that
  useEffect(() => {
    if (!song || !dur) return;
    getTiming(song.orderId, song.take, dur, song.lyrics).then(setTiming).catch(() => setTiming(null));
  }, [song, dur]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setIsPlaying(false));
    else a.pause();
  };

  if (error) {
    return (
      <div className="studio sp-page">
        <div className="sp">
          <div className="sp-hero">
            <p className="pk">SOL SONGS</p>
            <h2>Không mở được bài hát</h2>
            <p>{error}. Kiểm tra lại đường link người gửi chia sẻ.</p>
          </div>
          <div className="sp-foot"><button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button></div>
        </div>
      </div>
    );
  }

  // Dong dang hat: theo moc loi neu co
  const lines = timing?.lines ?? [];
  const onIdx = isPlaying || t > 0 ? lines.findIndex((l, i) => t >= l.start - 0.3 && t < (lines[i + 1]?.start ?? l.end + 1.5) - 0.05) : -1;
  let k = 0;

  return (
    <div className="studio sp-page">
      <div className="sp">
        <div className="sp-bar">
          <span className="sp-url">{location.host}/s/{code}</span>
        </div>
        <div className="sp-hero">
          <p className="pk">MỘT BÀI HÁT DÀNH TẶNG</p>
          <h2>{song?.recipient ?? '…'}</h2>
          {song && <h3>“{song.title}”</h3>}
          {song?.sender && <p>Từ {song.sender}</p>}
          <div className="sp-player">
            <button className="pbtn" aria-label={isPlaying ? 'Dừng' : 'Phát bài hát'} disabled={!song} onClick={toggle}>
              {isPlaying ? '❚❚' : '▶'}
            </button>
            <div className="bar" style={{flex: 1, margin: 0}}>
              <i style={{width: dur ? `${Math.min(100, (t / dur) * 100)}%` : 0}} />
            </div>
            <span>{mmss(t)}</span>
          </div>
          {song?.dedication && <blockquote>“{song.dedication}”</blockquote>}
          {song && (
            <audio
              ref={audio}
              src={song.audioUrl}
              preload="metadata"
              onLoadedMetadata={e => setDur(e.currentTarget.duration)}
              onTimeUpdate={e => setT(e.currentTarget.currentTime)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
            />
          )}
        </div>
        <div className="sp-lyrics">
          {song?.lyrics
            .filter(s => s.lines.length)
            .map((s, si) => (
              <div key={si}>
                <div className="sec">{s.name}</div>
                {s.lines.map((l, li) => {
                  const idx = k++;
                  return <div key={li} className={idx === onIdx ? 'on' : undefined}>{l}</div>;
                })}
              </div>
            ))}
        </div>
        <div className="sp-foot">
          <p>Được tạo trên <b>Sol Songs</b> — Sound you can see.</p>
          <button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button>
        </div>
      </div>
    </div>
  );
}
