// Trang tai khoan (markup + CSS theo ref/solsongs-v3.2.html, #vAcct -> .acct-page trong v32.css).
// Thu vien lay tu server: moi don cua tai khoan, chia "Bai hat da mua" / "Ban nhap chua mua".
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {PRICES, type OrderView} from '../shared/catalog';
import {avatarStyle, fetchSongs, initials, rename, useAccount, type User} from './account';
import {StudioShell} from './StudioShell';
import {DeleteBanner, PrivacyTab} from './Privacy';

const PREVIEW_SEC = 40;
const vnd = (n: number) => n.toLocaleString('vi-VN') + 'đ';
const day = (ms: number) => new Date(ms).toLocaleDateString('vi-VN');
const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** So tien da tra: bai va cac goi mua them, tru goi Solsong tang. */
const spentOf = (o: OrderView) =>
  o.unlocked
    ? PRICES.song + (o.dlPaid ? PRICES.download : 0) + (o.acoustic ? PRICES.acoustic : 0) + (o.karaokePaid && !o.karaokeFree ? PRICES.karaoke : 0) + (o.slideshowPaid ? PRICES.slideshow : 0) + (o.singPaid ? PRICES.sing : 0)
      - (o.gifts ?? []).reduce((n, g) => n + (g === 'acoustic' && !o.acoustic ? 0 : PRICES[g as keyof typeof PRICES] ?? 0), 0)
    : 0;

/** File nhac cua ban gui di; chua mo khoa thi doan nghe thu 40 giay may chu cat san (ban 1). */
function audioOf(o: OrderView): string | null {
  if (o.status !== 'ready' || !o.takes.length) return null;
  if (o.pick === 'acoustic' && o.acoustic?.take) return o.unlocked ? o.acoustic.take.audioUrl : null;
  const n = Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1);
  return o.unlocked ? o.takes[n].audioUrl : o.takes[n].previewUrl ?? null;
}

/** Length of the take being played, when the server knows it (shown before playing). */
function durOf(o: OrderView): number | null {
  if (o.pick === 'acoustic' && o.acoustic?.take) return o.acoustic.take.durationSec;
  return o.takes[Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1)]?.durationSec ?? null;
}

const BARS = 44;
/** Static spectrum shape per song (seeded by the order id) so the seekbar has a shape before playing. */
function idleShape(id: string): number[] {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return Array.from({length: BARS}, (_, i) => {
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    const r = ((h >>> 0) % 1000) / 1000;
    return 0.25 + 0.45 * Math.sin((i / BARS) * Math.PI) * (0.55 + 0.45 * r);
  });
}

/** Spectrum seekbar: click to seek, the played part is gold to pink, bars follow the music while playing. */
function Spectrum({id, progress, analyser, onSeek}: {id: string; progress: number; analyser: AnalyserNode | null; onSeek: (f: number) => void}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const shape = useRef(idleShape(id));
  const prog = useRef(progress);
  prog.current = progress;
  useEffect(() => {
    const c = cv.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const lv = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      if (analyser && lv) analyser.getByteFrequencyData(lv);
      const grad = g.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, '#FFC63D');
      grad.addColorStop(1, '#F0506E');
      const step = w / BARS;
      const bw = Math.max(1.5, step * 0.58);
      for (let i = 0; i < BARS; i++) {
        // Low bins carry most energy: spread the bars over the lower 3/4 of the bins
        const live = lv ? lv[Math.min(lv.length - 1, Math.floor((i / BARS) * lv.length * 0.75))] / 255 : 0;
        const v = Math.max(0.12, lv ? Math.max(shape.current[i] * 0.35, live) : shape.current[i]);
        const bh = Math.max(3, v * h);
        const x = i * step + (step - bw) / 2;
        g.fillStyle = (i + 0.5) / BARS <= prog.current ? grad : '#d8c4a4';
        g.beginPath();
        g.roundRect(x, (h - bh) / 2, bw, bh, bw / 2);
        g.fill();
      }
      if (analyser) raf = requestAnimationFrame(draw);
    };
    draw();
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // Not playing: redraw when progress changes. Playing: the animation loop reads prog.current.
  }, [analyser, analyser ? 0 : progress]);
  const seek = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onSeek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
  };
  return (
    <canvas
      ref={cv}
      className="spec"
      role="slider"
      aria-label="Tua bài hát"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onPointerDown={seek}
    />
  );
}

const metaOf = (o: OrderView) => [o.occasion, o.recipient ? `Tặng ${o.recipient}` : '', o.ownLyrics ? 'Lời của bạn' : ''].filter(Boolean).join(' · ');

export function AccountPage({user, ids, onUser, onOpen, onNew, onLogout, onHome, onAlbum}: {
  user: User;
  ids: string[];
  onUser: (u: User) => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onLogout: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const [songs, setSongs] = useState<OrderView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'paid' | 'draft' | 'privacy'>(() => (new URLSearchParams(location.search).get('account') === 'privacy' ? 'privacy' : 'paid'));
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(user.name);
  const [copied, setCopied] = useState<string | null>(null);
  const [play, setPlay] = useState<{id: string; t: number; dur: number} | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const ac = useRef<AudioContext | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const {openChat, convCount} = useAccount();
  const toChat = (o: OrderView) => openChat?.({orderId: o.id, title: o.title ?? `Bài hát cho ${o.recipient}`});

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const list = await fetchSongs(ids);
        if (stop) return;
        setSongs(list);
        setError(null);
        // Con bai dang tao: hoi lai sau it giay
        if (list.some(o => o.status === 'running')) window.setTimeout(load, 5000);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void load();
    return () => {
      stop = true;
      audio.current?.pause();
    };
  }, [user.email]);

  // Mac dinh mo tab co bai (chua mua bai nao thi mo ban nhap)
  useEffect(() => {
    if (songs && !songs.some(o => o.unlocked) && songs.length) setTab(t => (t === 'paid' ? 'draft' : t));
  }, [!!songs]);

  const all = songs ?? [];
  const paid = all.filter(o => o.unlocked);
  const drafts = all.filter(o => !o.unlocked);
  const list = tab === 'paid' ? paid : drafts;
  const spent = paid.reduce((s, o) => s + spentOf(o), 0);

  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    setAnalyser(null);
    setPlay(null);
  };

  /** Play song `o` from `frac` (0..1 of what may be heard: the whole song once bought, 40 s before). */
  const start = (o: OrderView, frac = 0) => {
    const src = audioOf(o);
    if (!src) return;
    audio.current?.pause();
    const a = new Audio(src);
    audio.current = a;
    const cap = o.unlocked ? Infinity : PREVIEW_SEC;
    const span = () => Math.min(a.duration || 0, cap);
    const done = () => {
      if (audio.current === a) stop();
    };
    a.onloadedmetadata = () => {
      if (frac > 0) a.currentTime = frac * span();
    };
    a.ontimeupdate = () => {
      if (audio.current !== a) return;
      if (a.currentTime >= cap) {
        a.pause();
        return done();
      }
      setPlay({id: o.id, t: a.currentTime, dur: span()});
    };
    a.onended = done;
    // Live spectrum: the AudioContext can only start after a user gesture (this click)
    try {
      ac.current ??= new AudioContext();
      const ctx = ac.current;
      void ctx.resume();
      const an = ctx.createAnalyser();
      an.fftSize = 128;
      an.smoothingTimeConstant = 0.8;
      ctx.createMediaElementSource(a).connect(an);
      an.connect(ctx.destination);
      setAnalyser(an);
    } catch {
      setAnalyser(null);
    }
    setPlay({id: o.id, t: 0, dur: 0});
    void a.play().catch(done);
  };

  const toggle = (o: OrderView) => (play?.id === o.id ? stop() : start(o));

  const seek = (o: OrderView, frac: number) => {
    const a = audio.current;
    if (play?.id === o.id && a && play.dur) {
      a.currentTime = frac * play.dur;
      setPlay({...play, t: a.currentTime});
    } else start(o, frac);
  };

  const copy = async (o: OrderView) => {
    const url = `${location.origin}/s/${o.shareCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(o.id);
    } catch {
      window.prompt('Link chia sẻ', url);
    }
    window.setTimeout(() => setCopied(c => (c === o.id ? null : c)), 1800);
  };

  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().replace(/\s+/g, ' ');
    if (n.length < 2) return;
    try {
      onUser(await rename(n));
      setRenaming(false);
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : String(e2));
    }
  };

  return (
    <StudioShell onHome={onHome} tab="song" onAlbum={onAlbum}>
      <section className="acct-page v32">
        <p className="eyebrow">TÀI KHOẢN CỦA BẠN</p>
        <h1>
          Xin chào, <em>{user.name}.</em>
        </h1>
        <DeleteBanner user={user} onUser={onUser} />
        <div className="aprof">
          <span className="av" style={avatarStyle(user.email)} title={user.name}>
            {initials(user.name)}
          </span>
          <div className="ai">
            {renaming ? (
              <form className="aren" onSubmit={saveName}>
                <input maxLength={40} value={name} onChange={e => setName(e.target.value)} autoFocus />
                <button className="btn primary sm" type="submit">Lưu</button>
              </form>
            ) : (
              <b>
                {user.name}{' '}
                <button className="linkish" type="button" onClick={() => (setName(user.name), setRenaming(true))}>
                  Đổi tên
                </button>
              </b>
            )}
            <small>
              {user.email} · tham gia {day(user.createdAt)}
            </small>
          </div>
          <div className="astats">
            <div>
              <b>{paid.length}</b>
              <small>bài đã mua</small>
            </div>
            <div>
              <b>{vnd(spent)}</b>
              <small>đã thanh toán</small>
            </div>
            <div>
              <b>{convCount}</b>
              <small>cuộc trò chuyện</small>
            </div>
          </div>
          <div className="aact">
            <button className="btn primary sm" type="button" onClick={onNew}>+ Tạo bài hát mới</button>
            {openChat && <button className="btn ghost sm" type="button" onClick={() => openChat()}>💬 Trò chuyện</button>}
            <button className="btn ghost sm" type="button" onClick={onLogout}>Đăng xuất</button>
          </div>
        </div>
        <div className="atabs" role="tablist">
          <button type="button" role="tab" className={tab === 'paid' ? 'on' : undefined} aria-selected={tab === 'paid'} onClick={() => (stop(), setTab('paid'))}>
            Bài hát đã mua · {paid.length}
          </button>
          <button type="button" role="tab" className={tab === 'draft' ? 'on' : undefined} aria-selected={tab === 'draft'} onClick={() => (stop(), setTab('draft'))}>
            Bản nháp chưa mua · {drafts.length}
          </button>
          <button type="button" role="tab" className={tab === 'privacy' ? 'on' : undefined} aria-selected={tab === 'privacy'} onClick={() => (stop(), setTab('privacy'))}>
            Dữ liệu &amp; quyền riêng tư
          </button>
        </div>
        {tab === 'privacy' && <PrivacyTab user={user} onUser={onUser} />}
        {error && <p className="note" style={{color: '#ff8a8a'}}>{error}</p>}
        {tab !== 'privacy' && (
        <div className="agrid">
          {!songs && !error && <div className="aempty">Đang tải thư viện…</div>}
          {songs && !list.length && (
            <div className="aempty">
              {tab === 'paid'
                ? 'Bạn chưa mua bài hát nào. Bài hát đã mở khoá sẽ được lưu ở đây — nghe lại, chép link chia sẻ hay tải về bất cứ lúc nào.'
                : 'Không có bản nháp nào. Mỗi bài bạn tạo nhưng chưa mở khoá sẽ nằm ở đây.'}
              <br />
              <button className="btn primary sm" type="button" style={{marginTop: 14}} onClick={onNew}>
                Tạo bài hát mới
              </button>
            </div>
          )}
          {list.map(o => {
            const on = play?.id === o.id;
            const playable = !!audioOf(o);
            return (
              <article key={o.id} className="acard">
                <div className="k">
                  {o.unlocked
                    ? `ĐÃ MUA · ${day(o.unlockedAt ?? o.createdAt)}`
                    : o.status === 'running'
                      ? 'ĐANG TẠO…'
                      : o.status === 'failed'
                        ? 'CHƯA TẠO ĐƯỢC'
                        : `BẢN NHÁP · ${day(o.createdAt)}`}
                </div>
                <h3>{o.title ?? `Bài hát cho ${o.recipient}`}</h3>
                <p className="mt">{metaOf(o)}</p>
                {playable ? (
                  <div className="pr">
                    <button className="pp" type="button" aria-label={on ? 'Dừng' : 'Phát'} onClick={() => toggle(o)}>
                      {on ? '❚❚' : '▶'}
                    </button>
                    <Spectrum
                      id={o.id}
                      progress={on && play.dur ? Math.min(1, play.t / play.dur) : 0}
                      analyser={on ? analyser : null}
                      onSeek={f => seek(o, f)}
                    />
                    <span className="stm">
                      {on && play.dur ? `${tsec(play.t)} / ${tsec(play.dur)}` : !o.unlocked ? 'nghe thử 0:40' : durOf(o) ? tsec(durOf(o)!) : ''}
                    </span>
                  </div>
                ) : (
                  <div className={o.status === 'failed' ? 'ast bad' : 'ast'}>
                    {o.status === 'running' ? (
                      <>
                        <i className="dot" /> Đang làm bài hát · thường mất vài phút
                      </>
                    ) : o.status === 'failed' ? (
                      'Chưa tạo được bài này. Mở chi tiết để thử lại.'
                    ) : (
                      'Chưa sẵn sàng để nghe.'
                    )}
                  </div>
                )}
                {o.unlocked ? (
                  <>
                    <div className="badges">
                      {o.shareRemoved ? <span style={{background: '#fde3d6', color: '#9a3b12'}}>Đã gỡ khỏi link chia sẻ</span> : <span>Link chia sẻ</span>}
                      {o.dlPaid && <span>Tải chất lượng cao</span>}
                      {o.acoustic && <span>Bản acoustic</span>}
                      {o.karaokePaid && <span>Karaoke</span>}
                      <span>{vnd(spentOf(o))}</span>
                    </div>
                    <div className="ft">
                      <button type="button" onClick={() => onOpen(o.id)}>Chi tiết</button>
                      {o.shareCode && !o.shareRemoved && (
                        <button type="button" onClick={() => void copy(o)}>
                          {copied === o.id ? 'Đã chép ✓' : 'Chép link'}
                        </button>
                      )}
                      {openChat && playable && <button type="button" onClick={() => toChat(o)}>Gửi vào trò chuyện</button>}
                    </div>
                  </>
                ) : (
                  <div className="ft">
                    {o.status === 'ready' ? (
                      <>
                        <button type="button" className="buy" onClick={() => onOpen(o.id)}>
                          Mở khoá {vnd(PRICES.song)}
                        </button>
                        <button type="button" onClick={() => onOpen(o.id)}>Chi tiết</button>
                        {openChat && <button type="button" onClick={() => toChat(o)}>Gửi nghe thử</button>}
                      </>
                    ) : (
                      <button type="button" onClick={() => onOpen(o.id)}>Chi tiết</button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
        )}
        <p className="note" style={{color: '#a9a4bb', marginTop: 18}}>
          Bài hát gắn với email <b>{user.email}</b>. Đăng nhập lại bằng email này trên thiết bị khác để mở thư viện.
        </p>
      </section>
    </StudioShell>
  );
}
