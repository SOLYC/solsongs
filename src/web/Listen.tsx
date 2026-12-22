// Trang nghe cho nguoi nhan (/s/<code>), theo hop thoai "Trang nghe" cua ref/solsongs-v1.8.html, lam thanh trang rieng
// de link mo duoc o moi thiet bi. Phat tron bai, loi sang theo cau dang hat.
// Trinh phat kieu app nghe nhac (mockups/player-playlist.html): khung video lyric, thanh tua, lui/toi 10 giay, lap lai.
import {useEffect, useRef, useState} from 'react';
import type {LyricTiming, ShareView} from '../shared/album';
import {getShare, getTiming, MOCK} from './api';
import {loadImage, paint} from './lyricVideo';
import {Icon, IconBtn, mediaSession, PlayBtn, RepeatBtn, Seek, shareLink} from './PlayerControls';
import {LegalStrip} from './Solyc';
import {WaveMark} from './StudioShell';
import {ReportLink} from './ReportSheet';
import './studio.css';

/** Hoi lai moc loi moi 15 giay, toi da 20 phut. */
const REMEASURE_MS = 15_000;
const REMEASURE_TRIES = 80;

export function Listen({code, onCreate}: {code: string; onCreate: () => void}) {
  const [song, setSong] = useState<ShareView | null>(null);
  const [cover, setCover] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timing, setTiming] = useState<LyricTiming | null>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [note, setNote] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Video anh ky niem (chu bai bat hien tren trang nghe): phat khong tieng, bam theo nhac
  const video = useRef<HTMLVideoElement>(null);
  // "Video ban hat" va video anh cung co thi nguoi nhan doi qua lai duoc
  const [tab, setTab] = useState<'sing' | 'photos'>('sing');
  const sing = song?.sing && (tab === 'sing' || !song.slideshowUrl) ? song.sing : null;
  /** Dang phat ngoai doan co hinh hat: hien khung chu chay thay cho hinh dung. */
  const outside = !!sing && (t > 0 || isPlaying) && (t < sing.start || t >= sing.end - 0.1);
  const videoUrl = sing?.url ?? song?.slideshowUrl ?? null;

  useEffect(() => {
    getShare(code)
      .then(s => {
        setSong(s);
        document.title = `${s.title} · Solsong`;
        if (s.coverUrl) loadImage(s.coverUrl).then(setCover, () => setCover(null));
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, [code]);

  // Moc loi theo do dai file nhac that
  // Moc do that (tach giong + Whisper) co the xong sau vai phut: dang dung uoc luong thi hoi lai den khi co.
  useEffect(() => {
    if (!song || !dur) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const load = () =>
      getTiming(song.orderId, song.take, dur, song.lyrics, song.code)
        .then(t => {
          if (stop) return;
          setTiming(t);
          if (!t.measured && ++tries < REMEASURE_TRIES) timer = setTimeout(load, REMEASURE_MS);
        })
        .catch(() => !stop && setTiming(null));
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [song, dur]);

  // Ve khung video lyric: chay theo nhac khi dang phat, dung yen o vi tri hien tai khi tam dung
  const draw = () => {
    const c = canvas.current?.getContext('2d', {alpha: false});
    const a = audio.current;
    if (!c || !song) return;
    const now = a?.currentTime ?? 0;
    const started = isPlaying || now > 0;
    paint(c, now, {
      title: song.title,
      forName: song.recipient,
      sub: song.sender ? `Từ ${song.sender}` : '',
      theme: 'light',
      cover,
      lines: started ? (timing?.lines ?? []) : null,
      dur: dur || 1,
      levels: null,
      hint: 'Bấm ▶ để nghe',
    });
  };
  useEffect(() => {
    if (!isPlaying) return void draw();
    let raf = 0;
    const loopFn = () => {
      draw();
      raf = requestAnimationFrame(loopFn);
    };
    loopFn();
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, song, cover, timing, dur]);
  useEffect(() => {
    if (!isPlaying) draw();
  }, [t]);

  // Video anh: theo vi tri nhac (lech qua 0,25 giay thi tua lai), dung/chay cung nhac
  useEffect(() => {
    const v = video.current;
    const a = audio.current;
    if (!v || !a) return;
    const at = Math.max(0, a.currentTime - (sing?.start ?? 0));
    if (!outside && Math.abs(v.currentTime - at) > 0.25) v.currentTime = at;
    if (outside && !v.paused) return v.pause();
    if (isPlaying && !outside && v.paused) void v.play().catch(() => {});
    if (!isPlaying && !v.paused) v.pause();
  }, [isPlaying, t, videoUrl, outside]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setIsPlaying(false));
    else a.pause();
  };
  const seek = (sec: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = Math.max(0, Math.min(sec, (dur || a.duration || 0) - 0.1));
    setT(a.currentTime);
  };

  const ctl = useRef({toggle, seek});
  ctl.current = {toggle, seek};
  useEffect(() => {
    if (!song) return;
    mediaSession(
      {title: song.title, artist: !song.recipient ? song.sender || 'Solsong' : song.sender ? `${song.sender} tặng ${song.recipient}` : `Tặng ${song.recipient}`, cover: song.coverUrl},
      {
        play: () => audio.current?.paused && ctl.current.toggle(),
        pause: () => !audio.current?.paused && ctl.current.toggle(),
        seekbackward: () => ctl.current.seek((audio.current?.currentTime ?? 0) - 10),
        seekforward: () => ctl.current.seek((audio.current?.currentTime ?? 0) + 10),
        seekto: sec => ctl.current.seek(sec),
      },
    );
    return () => mediaSession(null, {});
  }, [song]);

  const share = async () => {
    const r = await shareLink(song?.title ?? 'Solsong');
    if (r === 'copied') {
      setNote('Đã chép link bài hát');
      setTimeout(() => setNote(''), 2000);
    }
  };

  if (error === 'REMOVED') {
    return (
      <div className="studio sp-page">
        <div className="rp-gone">
          <div style={{fontSize: 42}}>🔇</div>
          <h2>Bài hát này không còn khả dụng</h2>
          <p>Bài đã bị gỡ vì không phù hợp với chính sách nội dung của Solsong.</p>
          <button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button>
        </div>
        <LegalStrip />
      </div>
    );
  }
  if (error) {
    return (
      <div className="studio sp-page">
        <div className="sp">
          <div className="sp-hero">
            <p className="pk">SOLSONG</p>
            <h2>Không mở được bài hát</h2>
            <p>{error}. Kiểm tra lại đường link người gửi chia sẻ.</p>
          </div>
          <div className="sp-foot"><button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button></div>
        </div>
        <LegalStrip />
      </div>
    );
  }

  // Dong dang hat: theo moc loi neu co
  const lines = timing?.lines ?? [];
  const onIdx = isPlaying || t > 0 ? lines.findIndex((l, i) => t >= l.start - 0.3 && t < (lines[i + 1]?.start ?? l.end + 1.5) - 0.05) : -1;
  let k = 0;

  return (
    <div className="studio sp-page">
      <div className="sp pl">
        <div className="pl-top">
          <span className="pl-logo"><WaveMark width={22} height={17} className="pl-mark" />Solsong</span>
          <span>MỘT BÀI HÁT DÀNH TẶNG</span>
        </div>
        {song?.sing && song.slideshowUrl && (
          <div className="sg-tabs">
            <span className="ss-seg">
              <button className={tab === 'sing' ? 'on' : undefined} aria-pressed={tab === 'sing'} onClick={() => setTab('sing')}>Video hát</button>
              <button className={tab === 'photos' ? 'on' : undefined} aria-pressed={tab === 'photos'} onClick={() => setTab('photos')}>Ảnh kỷ niệm</button>
            </span>
          </div>
        )}
        <div className="pl-art" onClick={toggle}>
          {videoUrl && (
            <video key={videoUrl} ref={video} className={`${sing || song?.slideshowRatio === '16:9' ? 'land' : ''}${outside ? ' off' : ''}`} src={videoUrl} muted playsInline preload="auto" aria-label={sing ? 'Video hát, tạo bằng AI' : 'Video ảnh kỷ niệm'} />
          )}
          {(!videoUrl || sing) && <canvas ref={canvas} className={videoUrl && !outside ? 'off' : undefined} width={540} height={960} aria-label="Video lời bài hát" />}
        </div>
        <div className="pl-meta">
          <div>
            <h2>{song?.title ?? '…'}</h2>
            {song && song.recipient && <p>{song.sender ? <><b>{song.sender}</b> tặng {song.recipient}</> : <>Tặng <b>{song.recipient}</b></>}</p>}
          </div>
          <IconBtn label="Chia sẻ bài hát" onClick={() => void share()}>{Icon.share}</IconBtn>
        </div>
        {note && <p className="pl-note" aria-live="polite">{note}</p>}
        <Seek t={t} dur={dur} onSeek={seek} />
        <div className="pl-ctl">
          <RepeatBtn mode={loop ? 2 : 0} label={loop ? 'Lặp lại bài: bật' : 'Lặp lại bài: tắt'} onClick={() => setLoop(v => !v)} />
          <IconBtn label="Lùi 10 giây" big disabled={!song} onClick={() => seek(t - 10)}>{Icon.back10}</IconBtn>
          <PlayBtn playing={isPlaying} disabled={!song} onClick={toggle} />
          <IconBtn label="Tới 10 giây" big disabled={!song} onClick={() => seek(t + 10)}>{Icon.fwd10}</IconBtn>
          {song?.dlPaid ? (
            <a
              className="pl-ico"
              href={MOCK ? song.audioUrl : `/api/orders/${song.orderId}/mp3/${song.take}`}
              download={`${song.title}.mp3`}
              title="Tải bài hát"
              aria-label="Tải bài hát">
              {Icon.download}
            </a>
          ) : (
            <span className="pl-ico" aria-hidden="true" />
          )}
        </div>
        {videoUrl && (
          <div className="pl-vdl">
            <a className="btn primary sm" href={`${videoUrl}${videoUrl.includes('?') ? '&' : '?'}dl=1`} download>⬇ Tải video · MP4</a>
          </div>
        )}
        {song?.dedication && <blockquote className="pl-ded">“{song.dedication}”</blockquote>}
        {song && (
          <audio
            ref={audio}
            src={song.audioUrl}
            preload="metadata"
            loop={loop}
            onLoadedMetadata={e => setDur(e.currentTarget.duration)}
            onTimeUpdate={e => setT(e.currentTarget.currentTime)}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
          />
        )}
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
          <p>Được tạo trên <b>Solsong</b> — Sound you can see.</p>
          <button className="btn primary" onClick={onCreate}>Tạo bài hát tặng người bạn thương →</button>
          {song && <ReportLink songs={[{share: song.code, title: song.title}]} />}
        </div>
      </div>
      <LegalStrip />
    </div>
  );
}
