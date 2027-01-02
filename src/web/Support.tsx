// Tro ly ho tro khach (mockup mockups/ho-tro-khach.html). SupportPane la khung hoi dap, dung trong cua so Tro chuyen (Chat.tsx)
// va trong cua so gon SupportWidget (trang chu, hoac khi chua dang nhap).
import {Fragment, useEffect, useRef, useState, type SyntheticEvent} from 'react';
import {type ClaimPrefill, SUPPORT_TEXT_MAX, type SupportAct, type SupportCard, type SupportMsg} from '../shared/support';
import type {User} from './account';
import {MOCK} from './api';
import {ICON_CHAT, hhmm} from './chatParts';
import {COMPOSE_LABEL, ComposeBar, type ComposeNav, ComposePicks, composing, ComposeUi, type FlowItem, useCompose} from './Compose';
import {CLAIM_PATH} from './Solyc';
import {WaveMark} from './StudioShell';
import {askSupport, getSupport, savePrefill} from './supportApi';
import {COMPOSE_TEXT_MAX, MEMORY_MAX} from '../shared/compose';
import {HEAR_SEC} from '../shared/hear';
import {useMic} from './useMic';
import {Turnstile, type TurnstileHandle} from './Turnstile';

const ASK_GUEST = ['Giá thế nào?', 'Người nhận có cần tải app không?', 'Kiểm tra đơn của tôi'];
const ASK_USER = ['Trả tiền rồi mà bài vẫn khoá', 'Bài của tôi xong chưa?', 'Mua gói tải về mà không tải được'];

export type SupportNav = ComposeNav & {onSong: (id: string) => void; onSongs: () => void};

/** Khach hoi luc chua dang nhap roi bam Dang nhap: giu cau do lai (khung chat bi go khi cong dang nhap mo), dang nhap xong thi hoi lai. */
let afterLogin: string | null = null;
export const askAfterLogin = () => afterLogin !== null || composing();

const ICON_MIC = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
  </svg>
);

export const BotAv = ({small}: {small?: boolean}) => (
  <span className={small ? 'av bot s' : 'av bot'} aria-hidden="true">
    <WaveMark width={small ? 17 : 22} height={small ? 13 : 17} />
  </span>
);

const Card = ({c}: {c: SupportCard}) => (
  <div className="dc">
    <div className="k">{c.label}</div>
    <h5>{c.title}</h5>
    <dl>
      {c.rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
    <span className={`pst ${c.status.tone}`}>{c.status.text}</span>
  </div>
);

function toClaim(p?: ClaimPrefill) {
  savePrefill(p);
  location.assign(MOCK ? `${CLAIM_PATH}?mock=1` : CLAIM_PATH);
}

export function SupportPane({user, nav, onClose, onBack}: {user: User | null; nav: SupportNav; onClose: () => void; /** Co khi nam trong cua so Tro chuyen. */ onBack?: () => void}) {
  const [msgs, setMsgs] = useState<SupportMsg[] | null>(null);
  const [left, setLeft] = useState(1);
  const [draft, setDraft] = useState('');
  /** Cau dang cho tra loi, va cau gui hong. */
  const [wait, setWait] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(0);
  /** Da hoi cau nao trong lan mo nay chua: chua thi goi y tao bai o cuoi doan chat cu. */
  const [asked, setAsked] = useState(false);
  const long = useRef<HTMLTextAreaElement>(null);
  const human = useRef<TurnstileHandle>(null);
  const flow = useCompose(user, {onLogin: nav.onLogin, onMade: nav.onMade, onForm: a => {
    onClose();
    nav.onForm(a);
  }}, async () => (await human.current?.take()) ?? '');

  /** Chu trong o go co phan do noi ra: doi sang o nhieu dong de khach doc lai duoc ca cau. */
  const [spoke, setSpoke] = useState(false);
  const textMax = !flow.active ? SUPPORT_TEXT_MAX : flow.rewriting ? MEMORY_MAX : COMPOSE_TEXT_MAX;
  const [cut, setCut] = useState(false);
  /** May tinh: noi xong thi dat con tro vao o go (dien thoai thi khong, ban phim se che man hinh). */
  const toBox = useRef(false);
  const mic = useMic(flow.active && flow.long ? HEAR_SEC.story : HEAR_SEC.ask, user?.email, text => {
    const all = [draft.trim(), text].filter(Boolean).join(' ');
    setDraft(all.slice(0, textMax));
    setCut(all.length > textMax);
    setSpoke(true);
    toBox.current = matchMedia('(hover: hover)').matches;
  });
  const micNote = mic.msg || (cut ? 'Bạn nói hơi dài nên phần cuối bị bỏ. Bạn xem lại giúp nhé.' : '');
  const clearMic = () => {
    setSpoke(false);
    setCut(false);
    mic.clear();
  };

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || wait) return;
    const run = live.current;
    afterLogin = null;
    setDraft('');
    clearMic();
    setFailed(null);
    setAsked(true);
    setWait(q);
    try {
      const r = await askSupport(q, !!user);
      if (live.current !== run) return;
      if (flow.items.length) flow.append(...r.messages);
      else setMsgs(m => [...(m ?? []), ...r.messages]);
      setLeft(r.left);
    } catch (e) {
      if (live.current !== run) return;
      if ((e as {limit?: boolean}).limit) {
        setLeft(0);
        setDraft(q);
      } else setFailed(q);
    }
    setWait(null);
  };

  // Doi tai khoan thi la doan chat khac
  useEffect(() => {
    const run = ++live.current;
    setMsgs(null);
    setWait(null);
    setFailed(null);
    getSupport().then(
      r => {
        if (live.current !== run) return;
        setMsgs(r.messages);
        setLeft(r.left);
      },
      () => live.current === run && setMsgs([]),
    );
    return () => {
      live.current++;
    };
  }, [user?.email]);
  useEffect(() => {
    if (user && msgs && afterLogin) void ask(afterLogin);
  }, [msgs]);

  useEffect(() => {
    if (matchMedia('(hover: hover)').matches) input.current?.focus();
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.scrollBehavior = 'auto';
    el.scrollTop = el.scrollHeight;
    el.style.scrollBehavior = '';
  }, [msgs, wait, failed, left, flow.items, flow.busy, flow.fail]);

  // Doan tao bai nam trong trinh duyet, noi sau cac tin da luu tren server (tin nao co o ca hai noi thi chi hien mot lan)
  const inFlow = new Set(flow.items.map(m => m.id));
  const all: FlowItem[] = [...(msgs ?? []).filter(m => !inFlow.has(m.id)), ...flow.items];
  const last = all.at(-1);
  const lastClaim = [...all].reverse().find(m => m.claim)?.claim;
  const act = (a: SupportAct, m: SupportMsg) => {
    if (a.kind === 'create') return flow.start(all[all.indexOf(m) - 1]?.text);
    if (a.kind === 'claim') return toClaim(m.claim);
    if (a.kind === 'login') {
      afterLogin = flow.active ? null : all[all.indexOf(m) - 1]?.text ?? null;
      return nav.onLogin();
    }
    onClose();
    if (a.kind === 'song' && a.orderId) nav.onSong(a.orderId);
    else nav.onSongs();
  };
  const spent = left <= 0 && !flow.active;
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (mic.state !== 'idle') return;
    if (flow.active) {
      if (flow.busy || !draft.trim()) return;
      setDraft('');
      clearMic();
      flow.say(draft);
    } else if (!spent) void ask(draft);
  };
  // O ke chuyen cao dan theo chu, va khong che mat tin cuoi
  useEffect(() => {
    const el = long.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px`;
    if (toBox.current) {
      toBox.current = false;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    const m = box.current;
    if (m && m.scrollHeight - m.scrollTop - m.clientHeight < 160) m.scrollTop = m.scrollHeight;
  }, [draft, flow.long, spoke, mic.state]);
  const mine = (text: string, at?: number) => (
    <div className="col">
      <div className="bub">{text}</div>
      {at && <span className="tm">{hhmm(at)}</span>}
    </div>
  );

  return (
    <>
      <div className="chead">
        {onBack && <button className="icb cback" type="button" aria-label="Danh sách" onClick={onBack}>←</button>}
        <BotAv />
        <div className="t">
          <h4>Hỗ trợ Solsong</h4>
          <small>Trợ lý AI · trả lời ngay</small>
        </div>
        {flow.active ? <button className="icb" type="button" disabled={flow.busy} onClick={flow.toForm}>Điền mẫu</button>
          : user && <button className="icb" type="button" onClick={() => toClaim(lastClaim)}>Gửi nhân viên</button>}
        <button className={onBack ? 'icb cx cxm' : 'icb'} type="button" aria-label="Đóng" onClick={onClose}>✕</button>
      </div>
      {flow.active && <ComposeBar at={flow.bar} />}
      <div className="msgs" ref={box} aria-live="polite">
        <div className="m">
          <BotAv small />
          {mine(user
            ? `Chào ${user.name}, mình là trợ lý AI của Solsong. Mình cùng bạn làm bài hát mới được, hoặc xem giúp đơn hàng, thanh toán.`
            : 'Chào bạn, mình là trợ lý AI của Solsong. Mình có thể cùng bạn làm một bài hát, hoặc trả lời về giá và cách tặng.')}
        </div>
        {!msgs && <div className="sys">Đang tải…</div>}
        {msgs && all.map(m => (
          m.mine ? <div key={m.id} className="m mine">{mine(m.text, m.at)}</div> : (
            <Fragment key={m.id}>
            <div className={m.ui ? `m has-${m.ui.kind}` : 'm'}>
              <BotAv small />
              <div className={m.ui && m.ui.kind !== 'picks' ? 'col wide' : 'col'}>
                <div className="bub">{m.text}</div>
                <ComposeUi m={m} live={flow.active && m === last && !flow.busy} signedIn={!!user} flow={flow} onOpen={id => {
                  onClose();
                  nav.onSong(id);
                }} onEdit={text => {
                  setDraft(text);
                  if (text) window.setTimeout(() => long.current?.focus());
                }} />
                {m.card && <Card c={m.card} />}
                {m.acts && !(user && m.acts[0].kind === 'login') && (
                  <div className="acts">
                    {m.acts.map((a, i) => (
                      <button key={a.kind} className={`btn ${i ? 'ghost' : 'primary'} sm`} type="button" onClick={() => act(a, m)}>{a.label}</button>
                    ))}
                  </div>
                )}
                <span className="tm">{hhmm(m.at)}</span>
              </div>
            </div>
            {flow.active && m === last && !flow.busy && <ComposePicks m={m} flow={flow} />}
            </Fragment>
          )
        ))}
        {(wait ?? failed) && <div className="m mine">{mine((wait ?? failed)!)}</div>}
        {(wait || flow.busy) && (
          <div className="m tp">
            <BotAv small />
            <div className="col">
              <div className="bub" role="status" aria-label="Đang trả lời"><i /><i /><i /></div>
            </div>
          </div>
        )}
        {failed && (
          <div className="fail" role="alert">
            Chưa gửi được câu hỏi. <button type="button" onClick={() => void ask(failed)}>Gửi lại</button>
          </div>
        )}
        {flow.active && flow.fail && (
          <div className="fail" role="alert">
            {flow.fail.text}{' '}
            {!flow.fail.limit && <><button type="button" onClick={flow.retry}>Thử lại</button> hoặc </>}
            <button type="button" onClick={flow.toForm}>{flow.fail.limit ? 'Điền tiếp bằng mẫu' : 'điền tiếp bằng mẫu'}</button>
          </div>
        )}
        {flow.active && user && <Turnstile ref={human} action="create-song" />}
        {spent && !wait && (
          <div className="fail">
            Bạn đã hỏi hết lượt hôm nay. Mai bạn hỏi tiếp được, hoặc gửi cho nhân viên ngay bây giờ.{' '}
            <button type="button" onClick={() => toClaim(lastClaim)}>Gửi nhân viên</button>
          </div>
        )}
        {msgs && !flow.active && !asked && !wait && !failed && (
          <div className="sug">
            <button className={last?.ui?.kind === 'song' ? undefined : 'go'} type="button" onClick={() => flow.start()}>{last?.ui?.kind === 'song' ? 'Tạo bài khác' : COMPOSE_LABEL}</button>
            {!all.length && !spent && (user ? ASK_USER : ASK_GUEST).map(q => <button key={q} type="button" onClick={() => void ask(q)}>{q}</button>)}
          </div>
        )}
      </div>
      <form className="comp" autoComplete="off" onSubmit={submit}>
        {mic.state === 'rec' || mic.state === 'hear' ? (
          <div className="mic-on" role="status">
            {mic.state === 'rec' ? <><i aria-hidden="true" />Đang nghe<span aria-hidden="true">{`${Math.floor(mic.secs / 60)}:${String(mic.secs % 60).padStart(2, '0')}`}</span></> : 'Đang chuyển thành chữ…'}
          </div>
        ) : (flow.active && flow.long) || (spoke && !spent) ? (
          <textarea ref={long} rows={1} aria-label={flow.active && flow.long ? 'Kỷ niệm' : 'Câu hỏi'} maxLength={textMax} placeholder={flow.active ? flow.hint : 'Bạn cần giúp gì?'} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(hover: hover)').matches) submit(e);
          }} />
        ) : <input ref={input} aria-label="Câu hỏi" maxLength={textMax} placeholder={flow.active ? flow.hint : spent ? 'Hết lượt hỏi hôm nay' : 'Bạn cần giúp gì?'} disabled={spent} value={spent ? '' : draft} onChange={e => setDraft(e.target.value)} />}
        {mic.state === 'rec' || mic.state === 'hear'
          ? <button className="cb" type="button" aria-label="Huỷ, không dùng lời vừa nói" onClick={mic.cancel}>✕</button>
          : <button className="cb" type="button" aria-label="Nói thay vì gõ" disabled={spent || !!wait || flow.busy || !msgs || mic.state === 'open'} onClick={() => {
            setCut(false);
            void mic.start();
          }}>{ICON_MIC}</button>}
        {mic.state === 'rec'
          ? <button className="cb send" type="button" aria-label="Nói xong" onClick={mic.stop}>✓</button>
          : <button className="cb send" type="submit" aria-label="Gửi" disabled={spent || !!wait || flow.busy || !msgs || mic.state !== 'idle'}>➤</button>}
      </form>
      {micNote && <p className="note mic-msg" role="alert">{micNote}</p>}
      <p className="note">{mic.state === 'rec' || mic.state === 'hear' ? 'Giọng nói được gửi cho OpenAI để chuyển thành chữ. Solsong không lưu bản thu.' : 'Trợ lý AI có thể nhầm. Đừng gửi mật khẩu, mã đăng nhập hay số thẻ.'}</p>
    </>
  );
}

/** Nut "Hỗ trợ" va cua so gon, chi co doan chat voi tro ly. */
export function SupportWidget({user, nav, open, setOpen}: {user: User | null; nav: SupportNav; open: boolean; setOpen: (v: boolean) => void}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      <button className="fab v32" type="button" aria-label="Mở hỗ trợ" aria-expanded={open} onClick={() => setOpen(!open)}>
        {ICON_CHAT}
        <span className="l">Hỗ trợ</span>
      </button>
      {open && (
        <section className="cw v32 mini inconv" aria-label="Hỗ trợ Solsong">
          <div className="cmain">
            <SupportPane user={user} nav={nav} onClose={() => setOpen(false)} />
          </div>
        </section>
      )}
    </>
  );
}
