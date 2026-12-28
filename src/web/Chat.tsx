// Tro chuyen giua nguoi dung (markup + CSS theo ref/solsongs-v3.2.html: .fab, .cw trong v32.css).
// Tim nhau bang email, nhan tin, nhom, gui bai hat, tha tim, "dang nghe". Hoi lai server vai giay mot lan.
import {useEffect, useRef, useState, type FormEvent} from 'react';
import type {ChatConv, ChatMessage, ChatSong, ChatThread, ChatUser} from '../shared/chat';
import {avatarStyle, fetchSongs, initials, isEmail, normEmail, type User} from './account';
import * as api from './chatApi';
import {hhmm, ICON_CHAT} from './chatParts';
import {askAfterLogin, BotAv, SupportPane, type SupportNav} from './Support';
import {WaveMark} from './StudioShell';

const LIST_OPEN_MS = 5000;
const LIST_CLOSED_MS = 20000;
const THREAD_MS = 3000;
const BEAT_MS = 3000;
const PREVIEW_SEC = 40;
const GAP_MS = 120_000;

export type ShareSong = {orderId: string; title: string};

function Av({u, cls = '', hidden}: {u: ChatUser; cls?: string; hidden?: boolean}) {
  return (
    <span className={`av ${cls}${hidden ? ' gap' : ''}`} style={avatarStyle(u.email)} title={u.name}>
      {initials(u.name)}
    </span>
  );
}

const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const first = (n: string) => n.split(' ').slice(-1)[0];

function convName(c: {members: ChatUser[]}, me: string) {
  const o = c.members.filter(u => u.email !== me).map(u => u.name);
  return o.length ? o.join(', ') : 'Chỉ mình bạn';
}

function preview(c: ChatConv, me: string) {
  const m = c.last;
  if (!m) return 'Chưa có tin nhắn';
  if (m.type === 'sys') return m.text;
  const who = m.from === me ? 'Bạn' : first(m.fromName);
  return `${who}: ${m.type === 'song' ? '♪ ' + m.text : m.text}`;
}

export function useChatUnread(user: User | null, isOpen: boolean) {
  const [convs, setConvs] = useState<ChatConv[]>([]);
  const [unread, setUnread] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!user) {
      setConvs([]);
      setUnread(0);
      return;
    }
    let stop = false;
    let timer = 0;
    const load = async () => {
      try {
        const r = await api.listConvs();
        if (stop) return;
        setConvs(r.convs);
        setUnread(r.unread);
      } catch {
        /* thu lai lan sau */
      }
      if (!stop) timer = window.setTimeout(load, isOpen ? LIST_OPEN_MS : LIST_CLOSED_MS);
    };
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [user?.email, isOpen, tick]);
  return {convs, unread, refresh: () => setTick(t => t + 1)};
}

export function Chat({user, open, convs, refresh, share, ids, onOpen, onClose, onShareDone, onMake, onLogout, nav}: {
  user: User;
  open: boolean;
  convs: ChatConv[];
  refresh: () => void;
  /** Bai dang cho gui (tu trang ket qua / tai khoan). */
  share: ShareSong | null;
  ids: string[];
  onOpen: () => void;
  onClose: () => void;
  onShareDone: () => void;
  onMake: () => void;
  onLogout: () => void;
  nav: SupportNav;
}) {
  const me = user.email;
  const [convId, setConvId] = useState<string | null>(null);
  /** Dang mo doan chat voi tro ly ho tro (khong phai cuoc tro chuyen trong danh sach). */
  const [help, setHelp] = useState(askAfterLogin);
  const [th, setTh] = useState<ChatThread | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<ChatUser | null | undefined>(undefined);
  const [pickAdd, setPickAdd] = useState(false);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState('');
  const [lib, setLib] = useState<{orderId: string; title: string; meta: string}[] | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [openLy, setOpenLy] = useState<string | null>(null);
  const [invited, setInvited] = useState(false);
  const [play, setPlay] = useState<{mid: string; t: number; dur: number} | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const msgsRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const qRef = useRef<HTMLInputElement>(null);

  // Tai tin nhan cuoc dang mo, hoi lai vai giay mot lan
  useEffect(() => {
    if (!open || !convId) return;
    let stop = false;
    let timer = 0;
    const load = async () => {
      try {
        const t = await api.getThread(convId);
        if (!stop) setTh(t);
      } catch (e) {
        if (!stop) setErr(e instanceof Error ? e.message : String(e));
      }
      if (!stop) timer = window.setTimeout(load, THREAD_MS);
    };
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [open, convId]);

  // Cuon xuong cuoi khi co tin moi (neu dang o cuoi)
  useEffect(() => {
    const el = msgsRef.current;
    if (!el || !atBottom.current) return;
    // CSS de cuon muot: tat tam de nhay thang xuong cuoi (nhu v3.2), tranh bi cat giua chung
    el.style.scrollBehavior = 'auto';
    el.scrollTop = el.scrollHeight;
    el.style.scrollBehavior = '';
  }, [th?.messages.length, convId]);

  // Tim nguoi dung theo email (chinh xac)
  const qn = normEmail(q);
  useEffect(() => {
    setInvited(false);
    if (!isEmail(qn) || qn === me) return setFound(undefined);
    let stop = false;
    setFound(undefined);
    const t = window.setTimeout(() => {
      api.findUser(qn).then(u => !stop && setFound(u), () => !stop && setFound(null));
    }, 250);
    return () => {
      stop = true;
      window.clearTimeout(t);
    };
  }, [qn]);

  // "Dang nghe": bao nhip khi dang phat
  useEffect(() => {
    if (!play || !convId) return;
    const msg = th?.messages.find(m => m.id === play.mid);
    if (!msg?.song) return;
    const title = msg.song.title;
    void api.listen(convId, title).catch(() => {});
    const t = window.setInterval(() => void api.listen(convId, title).catch(() => {}), BEAT_MS);
    return () => {
      window.clearInterval(t);
      void api.listen(convId, '').catch(() => {});
    };
  }, [play?.mid, convId]);

  useEffect(() => {
    if (!open) stopSong();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !open) return;
      if (libOpen) setLibOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, libOpen]);

  useEffect(() => () => audio.current?.pause(), []);
  // Mo cua so de gui bai: nhuong cho phan chon nguoi nhan
  useEffect(() => {
    if (share) setHelp(false);
  }, [share]);

  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : String(e));

  const select = (id: string | null) => {
    stopSong();
    setErr('');
    setTh(null);
    setLibOpen(false);
    setPickAdd(false);
    atBottom.current = true;
    setConvId(id);
    setHelp(false);
  };

  const dm = async () => {
    try {
      const id = await api.directWith(qn);
      setQ('');
      select(id);
      refresh();
    } catch (e) {
      fail(e);
    }
  };

  const add = async () => {
    if (!convId) return;
    try {
      setTh(await api.addMember(convId, qn));
      setQ('');
      setPickAdd(false);
      refresh();
    } catch (e) {
      fail(e);
    }
  };

  const invite = async () => {
    const txt = `${user.name} mời bạn tham gia Solsong để cùng nghe bài hát và trò chuyện: ${location.origin}/`;
    try {
      await navigator.clipboard.writeText(txt);
    } catch {
      /* van bao da chep */
    }
    setInvited(true);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = draft.trim();
    if (!t || !convId) return;
    setDraft('');
    atBottom.current = true;
    try {
      setTh(await api.sendText(convId, t));
      refresh();
    } catch (e2) {
      setDraft(t);
      fail(e2);
    }
  };

  const sendSong = async (orderId: string) => {
    if (!convId) return;
    setLibOpen(false);
    atBottom.current = true;
    try {
      setTh(await api.sendSong(convId, orderId));
      refresh();
    } catch (e) {
      fail(e);
    }
  };

  const openLib = async () => {
    if (libOpen) return setLibOpen(false);
    setLibOpen(true);
    try {
      const list = await fetchSongs(ids);
      setLib(list.filter(o => o.status === 'ready').map(o => ({orderId: o.id, title: o.title ?? `Bài hát cho ${o.recipient}`, meta: [o.occasion, o.recipient ? `Tặng ${o.recipient}` : 'Lời của bạn'].filter(Boolean).join(' · ')})));
    } catch {
      setLib([]);
    }
  };

  function stopSong() {
    audio.current?.pause();
    audio.current = null;
    setPlay(null);
  }

  const toggleSong = (m: ChatMessage) => {
    const s = m.song;
    if (!s?.audioUrl) return;
    if (play?.mid === m.id) return stopSong();
    stopSong();
    const a = new Audio(s.audioUrl);
    audio.current = a;
    const cap = s.full ? Infinity : PREVIEW_SEC;
    a.ontimeupdate = () => {
      if (a.currentTime >= cap) return stopSong();
      setPlay({mid: m.id, t: a.currentTime, dur: Math.min(a.duration || 0, cap)});
    };
    a.onended = stopSong;
    setPlay({mid: m.id, t: 0, dur: 0});
    void a.play().catch(stopSong);
  };

  const toggleHeart = async (m: ChatMessage) => {
    if (!th) return;
    const on = m.hearts.includes(me);
    setTh({...th, messages: th.messages.map(x => (x.id === m.id ? {...x, hearts: on ? x.hearts.filter(e => e !== me) : [...x.hearts, me]} : x))});
    await api.heart(m.id).catch(() => {});
  };

  const conv = convId ? convs.find(c => c.id === convId) ?? (th ? {...th} : null) : null;
  const memb = th?.members ?? conv?.members ?? [];
  const others = memb.filter(u => u.email !== me);
  const inConv = !!convId && memb.some(u => u.email === qn);

  return (
    <>
      <button className="fab v32" type="button" aria-label="Mở trò chuyện" onClick={() => (open ? onClose() : onOpen())}>
        {ICON_CHAT}
        <span className="l">Trò chuyện</span>
        {convs.reduce((s, c) => s + c.unread, 0) > 0 && <span className="bd">{Math.min(99, convs.reduce((s, c) => s + c.unread, 0))}</span>}
      </button>
      <section className={`cw v32${(convId && !pickAdd) || help ? ' inconv' : ''}`} aria-label="Trò chuyện Solsong" hidden={!open}>
        <aside className="cside">
          <div className="me">
            <Av u={user} />
            <div>
              <b>{user.name}</b>
              <small>{user.email}</small>
            </div>
            <button className="icb" type="button" onClick={onLogout}>Đăng xuất</button>
            <button className="icb cx" type="button" aria-label="Đóng" onClick={onClose}>✕</button>
          </div>
          <div className="csearch">
            <label htmlFor="cQ">TÌM NGƯỜI DÙNG</label>
            <input
              id="cQ"
              ref={qRef}
              type="search"
              inputMode="email"
              autoComplete="off"
              placeholder={pickAdd ? 'Dán email người muốn thêm…' : 'Dán email bạn bè, người thân…'}
              value={q}
              onChange={e => setQ(e.target.value)}
            />
            {qn &&
              (!isEmail(qn) ? (
                qn.includes('@') && (
                  <div className="found no">
                    <p>Tiếp tục nhập email đầy đủ…</p>
                  </div>
                )
              ) : qn === me ? (
                <div className="found no">
                  <p>Đây là email của bạn.</p>
                </div>
              ) : found === undefined ? (
                <div className="found no">
                  <p>Đang tìm…</p>
                </div>
              ) : found === null ? (
                <div className="found no">
                  <p>
                    <b style={{color: '#fff', display: 'inline'}}>{qn}</b> chưa có tài khoản Solsong.
                  </p>
                  <div className="acts">
                    {invited ? (
                      <p style={{marginTop: 4}}>Đã chép lời mời — dán gửi {qn} qua Zalo, Messenger hoặc email. Khi họ đăng ký bằng đúng email này, bạn sẽ tìm thấy họ ngay.</p>
                    ) : (
                      <button className="btn primary sm" type="button" onClick={() => void invite()}>Gửi lời mời tham gia</button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="found">
                  <div className="row">
                    <Av u={found} />
                    <div>
                      <b>{found.name}</b>
                      <small>{found.email}</small>
                    </div>
                  </div>
                  <div className="acts">
                    <button className="btn primary sm" type="button" onClick={() => void dm()}>Nhắn tin</button>
                    {conv && !inConv && (
                      <button className="btn ghost sm" type="button" onClick={() => void add()}>
                        + Thêm vào “{convName({members: memb}, me).slice(0, 22)}”
                      </button>
                    )}
                    {inConv && <small style={{alignSelf: 'center'}}>Đã ở trong cuộc trò chuyện này</small>}
                  </div>
                </div>
              ))}
          </div>
          <div className="pin">
            <button
              type="button"
              className={help ? 'ci on' : 'ci'}
              onClick={() => {
                select(null);
                setHelp(true);
              }}>
              <BotAv />
              <div>
                <b>
                  <span>Hỗ trợ Solsong</span>
                </b>
                <small>Hỏi về bài hát, thanh toán, khiếu nại</small>
              </div>
            </button>
          </div>
          <div className="clabel">CUỘC TRÒ CHUYỆN</div>
          <div className="clist">
            {convs.length ? (
              convs.map(c => {
                const os = c.members.filter(u => u.email !== me);
                return (
                  <button key={c.id} type="button" className={`ci${c.id === convId ? ' on' : ''}${c.unread ? ' un' : ''}`} onClick={() => select(c.id)}>
                    {os.length > 1 ? (
                      <span className="avs">
                        {os.slice(0, 2).map(o => <Av key={o.email} u={o} cls="s" />)}
                      </span>
                    ) : (
                      <Av u={os[0] ?? user} />
                    )}
                    <div>
                      <b>
                        <span>{convName(c, me)}</span>
                        <time>{hhmm(c.last?.at ?? c.updatedAt)}</time>
                      </b>
                      <small>{preview(c, me)}</small>
                    </div>
                    {c.unread > 0 && <i className="dot" />}
                  </button>
                );
              })
            ) : (
              <div className="cempty">
                Chưa có cuộc trò chuyện nào.
                <br />
                Dán email của một người thân vào ô tìm kiếm ở trên để bắt đầu.
              </div>
            )}
          </div>
        </aside>
        <div className="cmain">
          {help ? (
            open && <SupportPane user={user} nav={nav} onClose={onClose} onBack={() => setHelp(false)} />
          ) : !convId ? (
            <div className="welcome">
              <div>
                <WaveMark width={64} height={49} />
                <h4>
                  Gửi bài hát <em>cho người thương.</em>
                </h4>
                <p>Mỗi bài hát bạn tạo ở Solsong đều có thể gửi vào đây để mọi người cùng nghe, thả tim và trò chuyện.</p>
                <ol>
                  <li>
                    Dán email người nhận vào ô <b>Tìm người dùng</b>
                  </li>
                  <li>
                    Bấm <b>Nhắn tin</b> — hoặc thêm nhiều người để tạo nhóm
                  </li>
                  <li>
                    Bấm <b>♪</b> để gửi bài hát bạn vừa tạo
                  </li>
                </ol>
                {share && <p style={{color: 'var(--gold)'}}>Chọn một cuộc trò chuyện bên trái để gửi “{share.title}”.</p>}
              </div>
            </div>
          ) : (
            <>
              <div className="chead">
                <button className="icb cback" type="button" aria-label="Danh sách" onClick={() => select(null)}>←</button>
                {others.length > 1 ? (
                  <span className="avs">
                    {others.slice(0, 3).map(o => <Av key={o.email} u={o} cls="s" />)}
                  </span>
                ) : (
                  <Av u={others[0] ?? user} />
                )}
                <div className="t">
                  <h4>{convName({members: memb}, me)}</h4>
                  {th?.listening.length ? (
                    <small className="live">
                      🎧 {th.listening.map(l => first(l.name)).join(', ')} đang nghe “{th.listening[0].title}”
                    </small>
                  ) : (
                    <small>
                      {memb.length} thành viên · {others.map(o => o.email).join(', ') || 'chỉ mình bạn'}
                    </small>
                  )}
                </div>
                <button
                  className="icb"
                  type="button"
                  onClick={() => {
                    setPickAdd(true);
                    window.setTimeout(() => qRef.current?.focus(), 30);
                  }}>
                  + Thêm người
                </button>
                <button className="icb cx cxm" type="button" aria-label="Đóng" onClick={onClose}>✕</button>
              </div>
              <div
                className="msgs"
                ref={msgsRef}
                onScroll={e => {
                  const el = e.currentTarget;
                  atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}>
                {!th && <div className="sys">Đang tải…</div>}
                {th && !th.messages.length && <div className="sys">Bắt đầu trò chuyện — gửi một lời chào hoặc một bài hát ♪</div>}
                {th?.messages.map((m, i) => {
                  if (m.type === 'sys') {
                    return (
                      <div key={m.id} className="sys">
                        {m.text} · {hhmm(m.at)}
                      </div>
                    );
                  }
                  const prev = th.messages[i - 1];
                  const u = memb.find(x => x.email === m.from) ?? {email: m.from, name: m.from};
                  const mine = m.from === me;
                  const cont = !!prev && prev.type !== 'sys' && prev.from === m.from && m.at - prev.at < GAP_MS;
                  return (
                    <div key={m.id} className={mine ? 'm mine' : 'm'}>
                      {!mine && <Av u={u} cls="s" hidden={cont} />}
                      <div className="col">
                        {!mine && !cont && others.length > 1 && <div className="who">{u.name}</div>}
                        {m.type === 'song' && m.song ? (
                          <SongCard
                            m={m}
                            s={m.song}
                            me={me}
                            play={play?.mid === m.id ? play : null}
                            lyOpen={openLy === m.id}
                            onPlay={() => toggleSong(m)}
                            onHeart={() => void toggleHeart(m)}
                            onLy={() => setOpenLy(openLy === m.id ? null : m.id)}
                          />
                        ) : m.type === 'song' ? (
                          <div className="bub">♪ Bài hát không còn</div>
                        ) : (
                          <div className="bub">{m.text}</div>
                        )}
                        <span className="tm">{hhmm(m.at)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              {err && <div className="cerr" style={{padding: '0 16px'}}>{err}</div>}
              {share && (
                <div className="share-bn">
                  <div>
                    Gửi bài hát <b>“{share.title}”</b> vào cuộc trò chuyện này?
                  </div>
                  <button
                    className="btn primary sm"
                    type="button"
                    onClick={() => {
                      const s = share;
                      onShareDone();
                      void sendSong(s.orderId);
                    }}>
                    Gửi
                  </button>
                  <button className="icb" type="button" onClick={onShareDone}>Huỷ</button>
                </div>
              )}
              <form className="comp" autoComplete="off" onSubmit={e => void submit(e)}>
                {libOpen && (
                  <div className="lib">
                    <h6>BÀI HÁT CỦA BẠN</h6>
                    {!lib && <div className="cempty">Đang tải…</div>}
                    {lib && !lib.length && (
                      <div className="cempty">
                        Bạn chưa có bài hát nào.
                        <br />
                        <button className="btn primary sm" type="button" style={{marginTop: 10}} onClick={onMake}>Tạo bài hát mới</button>
                      </div>
                    )}
                    {lib?.map(s => (
                      <button key={s.orderId} className="it" type="button" onClick={() => void sendSong(s.orderId)}>
                        <span className="ic">♪</span>
                        <div>
                          <b>{s.title}</b>
                          <small>{s.meta}</small>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
                <button className="cb" type="button" title="Gửi bài hát của bạn" aria-label="Gửi bài hát" onClick={() => void openLib()}>♪</button>
                <input maxLength={1000} placeholder="Nhắn gì đó về bài hát…" value={draft} onChange={e => setDraft(e.target.value)} />
                <button className="cb send" type="submit" aria-label="Gửi">➤</button>
              </form>
            </>
          )}
        </div>
      </section>
    </>
  );
}

function SongCard({m, s, me, play, lyOpen, onPlay, onHeart, onLy}: {
  m: ChatMessage;
  s: ChatSong;
  me: string;
  play: {t: number; dur: number} | null;
  lyOpen: boolean;
  onPlay: () => void;
  onHeart: () => void;
  onLy: () => void;
}) {
  const on = m.hearts.includes(me);
  return (
    <div className="song">
      <div className="k">♪ BÀI HÁT · {s.owner.name.toUpperCase()}</div>
      <h5>{s.title}</h5>
      <div className="mt">{s.meta}</div>
      <div className="pr">
        <button className="pp" type="button" aria-label={play ? 'Dừng' : 'Phát'} disabled={!s.audioUrl} onClick={onPlay}>
          {play ? '❚❚' : '▶'}
        </button>
        <div className="sb">
          <i style={{width: play?.dur ? `${Math.min(100, (play.t / play.dur) * 100)}%` : 0}} />
        </div>
        <span className="stm">{play?.dur ? `${tsec(play.t)} / ${tsec(play.dur)}` : s.full ? '—' : 'nghe thử 0:40'}</span>
      </div>
      <div className="now" />
      <div className="ft">
        <button type="button" className={on ? 'on' : undefined} onClick={onHeart}>
          {on ? '♥' : '♡'} {m.hearts.length || ''}
        </button>
        {s.lyrics && (
          <button type="button" onClick={onLy}>Lời bài hát</button>
        )}
      </div>
      <div className="ly" hidden={!lyOpen}>{s.lyrics}</div>
    </div>
  );
}
