// Tro ly ho tro khach (mockup mockups/ho-tro-khach.html). SupportPane la khung hoi dap, dung trong cua so Tro chuyen (Chat.tsx)
// va trong cua so gon SupportWidget (trang chu, hoac khi chua dang nhap).
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {type ClaimPrefill, SUPPORT_TEXT_MAX, type SupportAct, type SupportCard, type SupportMsg} from '../shared/support';
import type {User} from './account';
import {MOCK} from './api';
import {ICON_CHAT, hhmm} from './chatParts';
import {CLAIM_PATH} from './Solyc';
import {WaveMark} from './StudioShell';
import {askSupport, getSupport, savePrefill} from './supportApi';

const ASK_GUEST = ['Giá thế nào?', 'Người nhận có cần tải app không?', 'Kiểm tra đơn của tôi'];
const ASK_USER = ['Trả tiền rồi mà bài vẫn khoá', 'Bài của tôi xong chưa?', 'Mua gói tải về mà không tải được'];

export type SupportNav = {onLogin: () => void; onSong: (id: string) => void; onSongs: () => void};

/** Khach hoi luc chua dang nhap roi bam Dang nhap: giu cau do lai (khung chat bi go khi cong dang nhap mo), dang nhap xong thi hoi lai. */
let afterLogin: string | null = null;
export const askAfterLogin = () => afterLogin !== null;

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

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || wait) return;
    const run = live.current;
    afterLogin = null;
    setDraft('');
    setFailed(null);
    setWait(q);
    try {
      const r = await askSupport(q, !!user);
      if (live.current !== run) return;
      setMsgs(m => [...(m ?? []), ...r.messages]);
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
  }, [msgs, wait, failed, left]);

  const lastClaim = [...(msgs ?? [])].reverse().find(m => m.claim)?.claim;
  const act = (a: SupportAct, m: SupportMsg) => {
    if (a.kind === 'claim') return toClaim(m.claim);
    if (a.kind === 'login') {
      afterLogin = msgs![msgs!.indexOf(m) - 1]?.text ?? null;
      return nav.onLogin();
    }
    onClose();
    if (a.kind === 'song' && a.orderId) nav.onSong(a.orderId);
    else nav.onSongs();
  };
  const spent = left <= 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!spent) void ask(draft);
  };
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
        {user && <button className="icb" type="button" onClick={() => toClaim(lastClaim)}>Gửi nhân viên</button>}
        <button className={onBack ? 'icb cx cxm' : 'icb'} type="button" aria-label="Đóng" onClick={onClose}>✕</button>
      </div>
      <div className="msgs" ref={box} aria-live="polite">
        <div className="m">
          <BotAv small />
          {mine(user
            ? `Chào ${user.name}, mình là trợ lý AI của Solsong. Mình xem được bài hát, thanh toán và khiếu nại của bạn. Bạn cần giúp gì?`
            : 'Chào bạn, mình là trợ lý AI của Solsong. Bạn cứ hỏi về giá, cách tạo bài hay cách tặng. Muốn xem đơn của bạn thì đăng nhập trước nhé.')}
        </div>
        {!msgs && <div className="sys">Đang tải…</div>}
        {msgs?.map(m => (
          m.mine ? <div key={m.id} className="m mine">{mine(m.text, m.at)}</div> : (
            <div key={m.id} className="m">
              <BotAv small />
              <div className="col">
                <div className="bub">{m.text}</div>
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
          )
        ))}
        {(wait ?? failed) && <div className="m mine">{mine((wait ?? failed)!)}</div>}
        {wait && (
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
        {spent && !wait && (
          <div className="fail">
            Bạn đã hỏi hết lượt hôm nay. Mai bạn hỏi tiếp được, hoặc gửi cho nhân viên ngay bây giờ.{' '}
            <button type="button" onClick={() => toClaim(lastClaim)}>Gửi nhân viên</button>
          </div>
        )}
        {msgs && !msgs.length && !wait && !failed && !spent && (
          <div className="sug">
            {(user ? ASK_USER : ASK_GUEST).map(q => <button key={q} type="button" onClick={() => void ask(q)}>{q}</button>)}
          </div>
        )}
      </div>
      <form className="comp" autoComplete="off" onSubmit={submit}>
        <input ref={input} aria-label="Câu hỏi" maxLength={SUPPORT_TEXT_MAX} placeholder={spent ? 'Hết lượt hỏi hôm nay' : 'Bạn cần giúp gì?'} disabled={spent} value={spent ? '' : draft} onChange={e => setDraft(e.target.value)} />
        <button className="cb send" type="submit" aria-label="Gửi" disabled={spent || !!wait || !msgs}>➤</button>
      </form>
      <p className="note">Trợ lý AI có thể nhầm. Đừng gửi mật khẩu, mã đăng nhập hay số thẻ.</p>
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
