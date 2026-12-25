// Trang "Xuong video" (/xuong-video, mockups/xuong-video.html): nguoi lam workflow quay xem lai tung goc truoc khi ghep.
import {type FormEvent, StrictMode, useCallback, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {type LabCam, type LabItem, type LabVideo, SYNC_SEC, type SyncWindow, verdict, windowTone} from '../../shared/singLab';
import {type SingStage, studioLabel} from '../../shared/singVideo';
import {fetchMe, logout, sendCode, verifyCode} from '../account';
import '../admin/admin.css';
import {ago, Err, KV, Loading, Seg, useAction, when} from '../admin/ui';
import {Turnstile, type TurnstileHandle} from '../Turnstile';
import {cutWav, decodeAudio, saveBlob} from '../wav';
import './lab.css';

type Viewer = {email: string; name: string; allowed: boolean; link: boolean};

/** Mo bang link bi mat (#k=ma): doi lay cookie roi bo ma khoi thanh dia chi. */
async function enter() {
  const key = /^#k=([\w-]+)$/.exec(location.hash)?.[1];
  if (!key) return;
  const r = await fetch('/api/lab/enter', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({key})});
  history.replaceState(null, '', location.pathname);
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? 'Không mở được link này.');
}

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/api/lab${path}`).catch(() => {
    throw new Error('Không nối được máy chủ. Kiểm tra mạng rồi thử lại.');
  });
  const j = (await r.json().catch(() => null)) as (T & {error?: string}) | null;
  if (r.status === 401) window.dispatchEvent(new Event('lab-logout'));
  if (!r.ok || !j) throw new Error(j?.error ?? 'Máy chủ không trả lời đúng. Thử lại sau ít phút.');
  return j;
}

/** Tai va tu tai lai sau moi `ms` (0: khong). Loi thi giu so cu. */
function usePoll<T>(path: string | null, ms: (d: T | null) => number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const every = useRef(ms);
  every.current = ms;
  useEffect(() => setData(null), [path]);
  useEffect(() => {
    if (!path) return;
    let gone = false;
    let timer = 0;
    const run = async () => {
      let next: T | null = null;
      try {
        next = await get<T>(path);
        if (gone) return;
        setData(next);
        setError('');
      } catch (e) {
        if (gone) return;
        setError((e as Error).message);
      }
      const wait = every.current(next);
      if (wait) timer = window.setTimeout(run, wait);
    };
    void run();
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [path, n]);
  return {data, error, reload: useCallback(() => setN(x => x + 1), [])};
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const mins = (ms: number) => (ms < 60_000 ? 'dưới 1 phút' : `${Math.round(ms / 60_000)} phút`);

// ── Dang nhap ──

function Login({onDone, note}: {onDone: () => void; note: string}) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{known: boolean; devCode?: string} | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [accept, setAccept] = useState(false);
  const bot = useRef<TurnstileHandle>(null);
  const {busy, error, run, setError} = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!sent) return setSent(await sendCode(email, (await bot.current?.take()) ?? ''));
      await verifyCode({email, code, remember: true, ids: [], ...(sent.known ? {} : {name, accept})});
      onDone();
    });
  };
  return (
    <main className="gatebox"><form className="card" onSubmit={submit}>
      <h1>Xưởng video bạn hát</h1>
      <p className="src">Trang nội bộ. Mở bằng link được gửi, hoặc đăng nhập bằng email đã được cấp quyền.</p>
      <Err text={note} />
      <label>Email<input type="email" autoComplete="email" required value={email} disabled={!!sent} onChange={e => setEmail(e.target.value)} /></label>
      {sent && <>
        <label>Mã 6 số vừa gửi tới email<input inputMode="numeric" autoComplete="one-time-code" required autoFocus value={code} onChange={e => setCode(e.target.value)} /></label>
        {sent.devCode && <p className="src">Máy dev: {sent.devCode}</p>}
        {!sent.known && <>
          <p className="src">Email này chưa có tài khoản Solsong, điền thêm để tạo.</p>
          <label>Tên hiển thị<input required minLength={2} maxLength={40} value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="tick"><input type="checkbox" required checked={accept} onChange={e => setAccept(e.target.checked)} /><span>Tôi đồng ý Điều khoản sử dụng và Chính sách bảo mật của Solsong</span></label>
        </>}
      </>}
      <Turnstile ref={bot} action="login" />
      <Err text={error} />
      <div className="row">
        <button className="btn pri" disabled={busy}>{sent ? 'Đăng nhập' : 'Nhận mã'}</button>
        {sent && <button type="button" className="btn" onClick={() => { setSent(null); setCode(''); setError(''); }}>Đổi email hoặc gửi lại mã</button>}
      </div>
    </form></main>
  );
}

// ── Mot goc quay ──

function Bars({sync, label}: {sync: SyncWindow[]; label: string}) {
  return (
    <div className="mt" role="img" aria-label={label}>
      {sync.map((w, i) => (
        <i key={i} className={windowTone(w)} style={{height: w ? `${Math.max(6, Math.round(w[1] * 100))}%` : 4}}
          title={`Giây ${i * SYNC_SEC}–${(i + 1) * SYNC_SEC}: ${w ? `khớp ${Math.round(w[1] * 100)}%, lệch ${w[0]} ms` : 'im lặng'}`} />
      ))}
    </div>
  );
}

type Song = () => Promise<AudioBuffer>;

/** Phat clip cung dung doan bai goc: hinh tu clip (tat tieng), tieng tu file WAV cat dung moc may chu da cat. */
function Player({cam, song}: {cam: LabCam; song: Song}) {
  const [src, setSrc] = useState<'goc' | 'clip'>('goc');
  const [wav, setWav] = useState('');
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const {start, secs} = cam;
  useEffect(() => {
    if (start === null || !secs) return;
    let url = '';
    let gone = false;
    song().then(b => {
      if (!gone) setWav(url = URL.createObjectURL(cutWav(b, start, secs)));
    }).catch(() => !gone && setError('Không tải được bài gốc, chỉ nghe được tiếng trong clip.'));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [song, start, secs]);
  const original = src === 'goc' && !!wav;
  const follow = () => {
    const v = video.current;
    const a = audio.current;
    if (!v || !a) return;
    if (!original || v.paused || v.seeking || v.readyState < 3) return a.pause();
    a.playbackRate = v.playbackRate;
    if (Math.abs(a.currentTime - v.currentTime) > 0.04) a.currentTime = v.currentTime;
    if (a.paused && v.currentTime < a.duration) void a.play().catch(() => setError('Trình duyệt chặn tiếng, bấm phát lại lần nữa.'));
  };
  useEffect(() => {
    if (video.current) video.current.muted = original;
    follow();
  }, [original]);
  return (
    <>
      <video ref={video} className="clip" src={cam.clip!} controls playsInline preload="metadata"
        onPlaying={follow} onPause={follow} onSeeking={follow} onSeeked={follow} onWaiting={follow} onEnded={follow} onTimeUpdate={follow} onRateChange={follow}
        onVolumeChange={() => { if (original && video.current && !video.current.muted) video.current.muted = true; }} />
      <audio ref={audio} src={wav || undefined} preload="auto" />
      <div className="row snd"><span>Nghe cùng:</span><Seg value={src} items={[['goc', 'Bài gốc'], ['clip', 'Tiếng model trả về']]} onPick={setSrc} /></div>
      {src === 'goc' && !wav && !error && <p className="src">Đang tải bài gốc…</p>}
      <Err text={error} />
    </>
  );
}

function Cam({cam, i, video, song}: {cam: LabCam; i: number; video: LabVideo; song: Song}) {
  const v = verdict(cam.sync);
  const [copied, setCopied] = useState(false);
  const cut = useAction();
  const facts = [
    cam.start !== null && cam.end !== null && `${clock(cam.start)} – ${clock(cam.end)} của bài`, cam.secs && `${cam.secs} giây`,
    cam.tookMs && `quay ${mins(cam.tookMs)}`, cam.cost && usd(cam.cost), cam.tries > 1 && `quay ${cam.tries} lần`,
  ].filter(Boolean).join(' · ');
  return (
    <section className="card cam">
      <h2>Đoạn {i + 1} · {cam.name} {cam.state === 'done' ? <span className={`b ${v.tone}`}>{v.label}</span> : <span className={`b ${cam.state === 'run' ? 'info' : 'none'}`}>{cam.state === 'run' ? 'Đang quay' : 'Chưa quay'}</span>}</h2>
      <div className="src">{facts}</div>
      {cam.clip ? (
        <>
          <Player key={cam.clip} cam={cam} song={song} />
          {cam.sync.length > 0 && <><div className="lab">Độ khớp với bài gốc, mỗi cột {SYNC_SEC} giây</div><Bars sync={cam.sync} label={v.label} /></>}
          <p className="why">{v.text}</p>
        </>
      ) : <div className="wait">{cam.state === 'run' ? `Model đang quay${cam.runSince ? `, đã chạy ${ago(cam.runSince)}` : ''}` : 'Chưa gửi quay'}</div>}
      <Err text={cam.error ? `Lần quay gần nhất lỗi: ${cam.error}` : ''} />
      <details><summary>Prompt {cam.promptExact ? 'đã gửi' : 'theo bản hiện tại'}</summary>
        {!cam.promptExact && <p className="src">Lần quay này chưa lưu prompt. Đây là prompt dựng lại từ bản đang dùng, có thể khác lúc quay.</p>}
        <pre>{cam.prompt}</pre>
        <button className="btn" onClick={() => void navigator.clipboard.writeText(cam.prompt).then(() => setCopied(true))}>{copied ? 'Đã chép' : 'Chép prompt'}</button>
      </details>
      <details><summary>Thông số gửi model</summary><KV rows={[
        ['Model', video.model], ['Hình', video.format], ['Thời lượng', cam.secs ? `${cam.secs} giây` : '—'], ['Mã task', <span className="mono">{cam.task ?? 'không lưu'}</span>],
      ]} /></details>
      <div className="row">
        {cam.clip && <a className="btn" href={`${cam.clip}&dl=1`}>Tải clip gốc</a>}
        {cam.start !== null && cam.secs && <button className="btn" disabled={cut.busy} onClick={() => void cut.run(async () => saveBlob(cutWav(await song(), cam.start!, cam.secs!), `${video.title} - ${video.id} - nhac goc ${i + 1}.wav`))}>Tải đoạn nhạc</button>}
      </div>
      <Err text={cut.error} />
    </section>
  );
}

// ── Mot video ──

const ORDER: SingStage[] = ['timing', 'prep', 'shoot', 'join', 'save', 'ready'];
function Steps({v}: {v: LabVideo}) {
  if (v.stage === 'failed') return <Err text={`Quay lỗi: ${v.error ?? 'không rõ'}`} />;
  const at = v.stage === 'review' ? 5 : ORDER.indexOf(v.stage);
  const cls = (done: boolean, now: boolean) => (done ? 'ok' : now ? 'info' : 'none');
  return (
    <div className="row">
      <span className={`b ${cls(at > 1, at <= 1)}`}>Cắt nhạc</span>
      {v.cams.map((c, i) => <span key={i} className={`b ${cls(c.state === 'done', c.state === 'run')}`}>Quay đoạn {i + 1}</span>)}
      <span className={`b ${cls(at === 5, at === 3 || at === 4)}`}>Ghép</span>
    </div>
  );
}

function Video({id}: {id: string}) {
  const {data: v, error, reload} = usePoll<LabVideo>(`/videos/${encodeURIComponent(id)}`, d => (d && (d.stage === 'ready' || d.stage === 'failed') ? 0 : 15_000));
  const cache = useRef<{url: string; buf: Promise<AudioBuffer>} | null>(null);
  const url = v?.song;
  /** Giai ma bai goc 1 lan, dung chung cho moi doan. */
  const song = useCallback<Song>(() => {
    if (!url) return Promise.reject(new Error('Chưa có bài'));
    if (cache.current?.url !== url) {
      const buf = decodeAudio(url);
      cache.current = {url, buf};
      buf.catch(() => (cache.current = null));
    }
    return cache.current!.buf;
  }, [url]);
  if (!v) return <Loading error={error} reload={reload} />;
  const off = v.cams.map((c, i) => ({i, tone: verdict(c.sync).tone})).filter(x => x.tone === 'bad' || x.tone === 'warn');
  return (
    <>
      <Err text={error} />
      {off.length > 0 && <div className="alert p1"><span className="tag">Lệch tiếng</span><span>Đoạn {off.map(x => x.i + 1).join(', ')}: tiếng model trả về khác bài gốc, nên miệng quay theo tiếng khác.</span></div>}
      <section className="card">
        <h2>{v.title}</h2>
        <div className="src">Đơn {v.id} · bắt đầu {when(v.startedAt)} · đoạn {clock(v.start)} – {clock(v.end)} · phòng thu {studioLabel(v.studio)} · tổng {usd(v.cost)}</div>
        <Steps v={v} />
      </section>
      <div className="cams">{v.cams.map((c, i) => <Cam key={i} cam={c} i={i} video={v} song={song} />)}</div>
      <section className="card">
        <h2>Đầu vào chung và kết quả</h2>
        <div className="src">Mọi đoạn cùng dùng hai ảnh này, mỗi đoạn một khúc nhạc riêng</div>
        <div className="io">
          <figure>{v.photo ? <a href={v.photo} target="_blank" rel="noreferrer"><img src={v.photo} alt="Ảnh người hát" /></a> : <div className="wait">Không còn ảnh</div>}<figcaption>Image 1 · người hát{v.look && <><br />Trang phục ghi vào prompt: {v.look}</>}</figcaption></figure>
          <figure><a href={v.studioImg} target="_blank" rel="noreferrer"><img src={v.studioImg} alt={`Phòng thu ${studioLabel(v.studio)}`} /></a><figcaption>Image 2 · phòng thu {studioLabel(v.studio)}</figcaption></figure>
          <figure>{v.final ? <video src={v.final} controls playsInline preload="metadata" /> : <div className="wait">Chưa ghép xong</div>}<figcaption>Video sau khi ghép{v.final && <> · <a href={`${v.final}&dl=1`}>Tải về</a></>}</figcaption></figure>
        </div>
      </section>
    </>
  );
}

function Lab({me, onLogout}: {me: Viewer; onLogout: () => void}) {
  const list = usePoll<{items: LabItem[]}>('/videos', () => 30_000);
  const [id, setId] = useState(() => decodeURIComponent(location.hash.slice(1)));
  useEffect(() => {
    const on = () => setId(decodeURIComponent(location.hash.slice(1)));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const items = list.data?.items;
  const cur = id || items?.[0]?.id;
  return (
    <>
      <header className="top"><h1>Xưởng video bạn hát</h1>{!me.link && <><span className="chip">Đăng nhập: <b>{me.name}</b></span><button className="btn" onClick={onLogout}>Đăng xuất</button></>}</header>
      <div className="wrap">
        <nav className="list" aria-label="Video gần đây">
          {!items ? <Loading error={list.error} reload={list.reload} /> : !items.length ? <p className="src">Chưa có video nào.</p> : items.map(x => (
            <a key={x.id} href={`#${x.id}`} className={`it${x.id === cur ? ' on' : ''}`} aria-current={x.id === cur ? 'page' : undefined}>
              <b>{x.title}</b><span className="mono">{x.id}</span><span className={`b ${x.tone}`}>{x.badge}</span><small>{when(x.startedAt)} · {Math.round(x.dur)} giây</small>
            </a>
          ))}
        </nav>
        <main>{cur && <Video key={cur} id={cur} />}</main>
      </div>
    </>
  );
}

function App() {
  const [me, setMe] = useState<Viewer | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const load = useCallback(() => {
    setError('');
    // fetchMe: lay site key chong bot cho man dang nhap
    Promise.all([get<{user: Viewer | null}>('/me'), fetchMe()]).then(([r]) => setMe(r.user), e => setError((e as Error).message));
  }, []);
  useEffect(() => {
    const open = () => void enter().then(() => setNote(''), e => setNote((e as Error).message)).then(load);
    open();
    const out = () => setMe(null);
    // Dan link vao tab dang mo san trang nay thi trinh duyet chi doi hash, khong tai lai
    const hash = () => location.hash.startsWith('#k=') && open();
    window.addEventListener('lab-logout', out);
    window.addEventListener('hashchange', hash);
    return () => {
      window.removeEventListener('lab-logout', out);
      window.removeEventListener('hashchange', hash);
    };
  }, [load]);
  const leave = () => void logout().catch(() => undefined).then(load);
  return (
    <div className="admin xv">
      {me === undefined ? error && <main className="gatebox"><Loading error={error} reload={load} /></main>
        : !me ? <Login onDone={load} note={note} />
          : me.allowed ? <Lab me={me} onLogout={leave} />
            : <main className="gatebox"><div className="card"><h1>Chưa có quyền xem</h1><p>Email {me.email} chưa được cấp quyền xem trang này.</p><button className="btn" onClick={leave}>Đăng nhập email khác</button></div></main>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
