// Cua so dang nhap bang ma 6 so gui qua email (markup + CSS theo ref/solsongs-v3.2.html, .gate/.gcard trong v32.css).
// Mo khi vao cac man ben trong ma chua dang nhap; trang chu va trang nghe /s/, /a/ khong can.
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {isEmail, normEmail, sendCode, verifyCode, type User} from './account';
import {SignupConsent} from './Privacy';
import {WaveMark} from './StudioShell';
import {Turnstile, type TurnstileHandle} from './Turnstile';

const LAST_KEY = 'solsongs_last_email';
const RESEND_S = 30;

const readLast = () => {
  try {
    return localStorage.getItem(LAST_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Ly do mo cong dang nhap (v3.4): tieu de va loi moi khac nhau. */
export type GateKind = 'acct' | 'listen' | 'pay' | 'chat';

const HEAD: Record<GateKind, [string, string, (t: string) => string]> = {
  acct: ['Đăng nhập bằng ', 'email của bạn', () => 'Tài khoản lưu lại những bài hát bạn đã mua và giúp người thân tìm thấy bạn trong mục Trò chuyện.'],
  listen: ['Đăng nhập để ', 'nghe trọn bài', t => `Bạn đã nghe 40 giây của “${t}”. Đăng nhập bằng email để nghe trọn cả 2 bản — bài hát được lưu vào tài khoản của bạn.`],
  pay: ['Đăng nhập để ', 'mở khoá bài hát', t => `Bạn đã nghe thử “${t}”. Đăng nhập bằng email để thanh toán — bài hát sẽ được lưu vào tài khoản, nghe lại và chia sẻ bất cứ lúc nào.`],
  chat: ['Đăng nhập để ', 'trò chuyện', () => 'Người thân tìm thấy bạn bằng email, cùng nghe và gửi bài hát cho nhau.'],
};

export function Gate({ids, kind = 'acct', title, onDone, onHome, onClose}: {
  /** Bai da tao tren trinh duyet nay truoc khi dang nhap (gom vao tai khoan). */
  ids: string[];
  kind?: GateKind;
  /** Ten bai dang nghe (cho loi moi "nghe trọn" / "mở khoá"). */
  title?: string;
  onDone: (u: User) => void;
  onHome: () => void;
  /** Co thi hien nut dong va "Để sau" (dang nhap khong bat buoc). */
  onClose?: () => void;
}) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(readLast);
  const [remember, setRemember] = useState(true);
  const [known, setKnown] = useState(true);
  const [accept, setAccept] = useState(false);
  const [devCode, setDevCode] = useState<string | undefined>();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const firstRef = useRef<HTMLInputElement>(null);
  const human = useRef<TurnstileHandle>(null);

  useEffect(() => {
    document.body.classList.add('locked');
    return () => document.body.classList.remove('locked');
  }, []);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const head = HEAD[kind];
  useEffect(() => {
    window.setTimeout(() => firstRef.current?.focus(), 30);
  }, [step]);
  useEffect(() => {
    if (step !== 'code') return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [step]);
  const left = Math.max(0, RESEND_S - Math.floor((now - sentAt) / 1000));

  const send = async (em: string) => {
    setBusy(true);
    setErr('');
    try {
      const r = await sendCode(em, (await human.current?.take()) ?? '');
      setKnown(r.known);
      setDevCode(r.devCode);
      setCode('');
      setSentAt(Date.now());
      setNow(Date.now());
      setStep('code');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    const em = normEmail(email);
    if (!isEmail(em)) return setErr('Email chưa đúng định dạng.');
    setEmail(em);
    void send(em);
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return setErr('Mã gồm 6 chữ số.');
    const nm = name.trim().replace(/\s+/g, ' ');
    if (!known && nm.length < 2) return setErr('Hãy nhập tên hiển thị (ít nhất 2 ký tự).');
    if (!known && !accept) return setErr('Hãy đồng ý Điều kiện sử dụng và Chính sách bảo mật để tạo tài khoản.');
    setBusy(true);
    setErr('');
    try {
      const u = await verifyCode({email, code, name: known ? undefined : nm, remember, ids, accept: known ? undefined : accept});
      try {
        localStorage.setItem(LAST_KEY, email);
      } catch {
        /* trinh duyet chan luu */
      }
      onDone(u);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate v32" role="dialog" aria-modal="true" aria-label="Đăng nhập Solsong">
      <div className="gcard">
        {onClose && (
          <button className="gx" type="button" aria-label="Đóng" onClick={onClose}>
            ✕
          </button>
        )}
        <WaveMark width={64} height={49} />
        {step === 'email' ? (
          <>
            <p className="gk">BƯỚC 1 / 2</p>
            <h2>
              {head[0]}
              <em>{head[1]}</em>
            </h2>
            <p className="gs">{head[2](title ?? 'bài hát')}</p>
            <form onSubmit={submitEmail} noValidate>
              <label className="fld">
                <span>EMAIL CÁ NHÂN</span>
                <input ref={firstRef} type="email" autoComplete="email" inputMode="email" placeholder="ban@email.com" value={email} onChange={e => setEmail(e.target.value)} />
              </label>
              <label className="gchk">
                <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Ghi nhớ đăng nhập trên thiết bị này
              </label>
              <div className="cerr">{err}</div>
              <button className="btn primary big" type="submit" style={{width: '100%'}} disabled={busy}>
                {busy ? 'Đang gửi mã…' : 'Nhận mã đăng nhập →'}
              </button>
            </form>
            <p className="tiny">Không cần mật khẩu. Mỗi lần đăng nhập, Solsong gửi một mã 6 số tới email của bạn.</p>
          </>
        ) : (
          <>
            <p className="gk">BƯỚC 2 / 2</p>
            <h2>
              Nhập <em>mã 6 số</em>
            </h2>
            <p className="gs">
              Mã đã được gửi tới <b>{email}</b>. Mã có hiệu lực trong 10 phút.
            </p>
            {devCode && (
              <div className="mailbox" aria-live="polite">
                <small>HỘP THƯ DEMO · bản chính thức gửi mã qua email thật</small>
                <b>
                  Mã đăng nhập Solsong của bạn: <span className="code">{devCode}</span>
                </b>
              </div>
            )}
            <form onSubmit={submitCode} noValidate>
              <input
                ref={firstRef}
                className="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="••••••"
                aria-label="Mã 6 số"
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              {!known && (
                <label className="fld" style={{marginTop: 14}}>
                  <span>TÊN HIỂN THỊ (TÀI KHOẢN MỚI)</span>
                  <input maxLength={40} autoComplete="name" placeholder="Ví dụ: Minh Anh" value={name} onChange={e => setName(e.target.value)} />
                </label>
              )}
              {!known && <SignupConsent checked={accept} onChange={setAccept} />}
              <div className="cerr">{err}</div>
              <button className="btn primary big" type="submit" style={{width: '100%'}} disabled={busy || (!known && !accept)}>
                {busy ? 'Đang kiểm tra…' : known ? 'Đăng nhập' : 'Tạo tài khoản & đăng nhập'}
              </button>
            </form>
            <p className="tiny">
              <button className="linkish" type="button" onClick={() => (setStep('email'), setErr(''))}>
                ← Đổi email
              </button>{' '}
              ·{' '}
              <button className="linkish" type="button" disabled={!!left || busy} onClick={() => void send(email)}>
                {left ? `Gửi lại mã sau ${left}s` : 'Gửi lại mã'}
              </button>
            </p>
          </>
        )}
        <p className="gfoot">
          {onClose ? (
            <button className="linkish" type="button" onClick={onClose}>
              {kind === 'pay' || kind === 'listen' ? 'Để sau, tiếp tục nghe thử' : 'Để sau'}
            </button>
          ) : (
            <a
              href="/"
              onClick={e => {
                e.preventDefault();
                onHome();
              }}>
              ← Về trang chủ Solsong
            </a>
          )}
        </p>
        <Turnstile ref={human} action="login" />
      </div>
    </div>
  );
}
