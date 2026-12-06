// Trang tai khoan (markup + CSS theo ref/solsongs-v3.2.html, #vAcct -> .acct-page trong v32.css).
// Thu vien lay tu server: moi don cua tai khoan, chia "Bai hat da mua" / "Ban nhap chua mua".
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {PRICES, type OrderView} from '../shared/catalog';
import {avatarStyle, fetchSongs, initials, rename, useAccount, type User} from './account';
import {StudioShell} from './StudioShell';

const PREVIEW_SEC = 40;
const vnd = (n: number) => n.toLocaleString('vi-VN') + 'đ';
const day = (ms: number) => new Date(ms).toLocaleDateString('vi-VN');
const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** So tien da tra (gia lap): bai + goi tai ve + ban acoustic. */
const spentOf = (o: OrderView) => (o.unlocked ? PRICES.song + (o.dlPaid ? PRICES.download : 0) + (o.acoustic ? PRICES.acoustic : 0) : 0);

/** File nhac cua ban gui di (hoac ban 1 khi chua mo khoa). */
function audioOf(o: OrderView): string | null {
  if (o.status !== 'ready' || !o.takes.length) return null;
  if (o.pick === 'acoustic' && o.acoustic?.take) return o.acoustic.take.audioUrl;
  const n = Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1);
  return o.takes[n].audioUrl;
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
  const [tab, setTab] = useState<'paid' | 'draft'>('paid');
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(user.name);
  const [copied, setCopied] = useState<string | null>(null);
  const [play, setPlay] = useState<{id: string; t: number; dur: number} | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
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
    if (songs && !songs.some(o => o.unlocked) && songs.length) setTab('draft');
  }, [!!songs]);

  const all = songs ?? [];
  const paid = all.filter(o => o.unlocked);
  const drafts = all.filter(o => !o.unlocked);
  const list = tab === 'paid' ? paid : drafts;
  const spent = paid.reduce((s, o) => s + spentOf(o), 0);

  const stop = () => {
    audio.current?.pause();
    setPlay(null);
  };

  const toggle = (o: OrderView) => {
    if (play?.id === o.id) return stop();
    const src = audioOf(o);
    if (!src) return;
    audio.current?.pause();
    const a = new Audio(src);
    audio.current = a;
    const cap = o.unlocked ? Infinity : PREVIEW_SEC;
    a.ontimeupdate = () => {
      if (a.currentTime >= cap) {
        a.pause();
        setPlay(null);
        return;
      }
      setPlay({id: o.id, t: a.currentTime, dur: Math.min(a.duration || 0, cap)});
    };
    a.onended = () => setPlay(null);
    setPlay({id: o.id, t: 0, dur: 0});
    void a.play().catch(() => setPlay(null));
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
          <button type="button" role="tab" className={tab === 'paid' ? 'on' : undefined} aria-selected={tab === 'paid'} onClick={() => setTab('paid')}>
            Bài hát đã mua · {paid.length}
          </button>
          <button type="button" role="tab" className={tab === 'draft' ? 'on' : undefined} aria-selected={tab === 'draft'} onClick={() => setTab('draft')}>
            Bản nháp chưa mua · {drafts.length}
          </button>
        </div>
        {error && <p className="note" style={{color: '#ff8a8a'}}>{error}</p>}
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
                <div className="pr">
                  <button className="pp" type="button" aria-label={on ? 'Dừng' : 'Phát'} disabled={!playable} onClick={() => toggle(o)}>
                    {on ? '❚❚' : '▶'}
                  </button>
                  <div className="sb">
                    <i style={{width: on && play.dur ? `${Math.min(100, (play.t / play.dur) * 100)}%` : 0}} />
                  </div>
                  <span className="stm">{on && play.dur ? `${tsec(play.t)} / ${tsec(play.dur)}` : o.unlocked ? '—' : playable ? 'nghe thử 0:40' : '—'}</span>
                </div>
                <div className="now" />
                {o.unlocked ? (
                  <>
                    <div className="badges">
                      <span>Link chia sẻ</span>
                      {o.dlPaid && <span>Tải chất lượng cao</span>}
                      {o.acoustic && <span>Bản acoustic</span>}
                      <span>{vnd(spentOf(o))}</span>
                    </div>
                    <div className="ft">
                      {o.shareCode && (
                        <button type="button" onClick={() => void copy(o)}>
                          {copied === o.id ? 'Đã chép ✓' : 'Chép link'}
                        </button>
                      )}
                      <button type="button" onClick={() => onOpen(o.id)}>Mở bài</button>
                      {openChat && <button type="button" onClick={() => toChat(o)}>Gửi vào trò chuyện</button>}
                    </div>
                  </>
                ) : (
                  <div className="ft">
                    {o.status === 'ready' ? (
                      <>
                        <button type="button" className="buy" onClick={() => onOpen(o.id)}>
                          Mở khoá {vnd(PRICES.song)}
                        </button>
                        {openChat && <button type="button" onClick={() => toChat(o)}>Gửi nghe thử</button>}
                      </>
                    ) : (
                      <button type="button" onClick={() => onOpen(o.id)}>{o.status === 'running' ? 'Xem tiến độ' : 'Xem chi tiết'}</button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
        <p className="note" style={{color: '#a9a4bb', marginTop: 18}}>
          Bài hát gắn với email <b>{user.email}</b>. Đăng nhập lại bằng email này trên thiết bị khác để mở thư viện.
        </p>
      </section>
    </StudioShell>
  );
}
