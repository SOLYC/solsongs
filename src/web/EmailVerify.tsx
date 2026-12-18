// Xac minh email bang ma 6 so ngay trong buoc gui (mockups/xac-minh-email-chuong-8.html).
// Xac minh xong = dang nhap (cung he thong ma dang nhap), bai tao ra gan vao tai khoan do.
import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {sendCode, verifyCode, type User} from './account';
import {Turnstile, type TurnstileHandle} from './Turnstile';
import {SignupConsent} from './Privacy';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESEND_S = 30;
const LAST_KEY = 'solsongs_last_email';

/** Ten hien thi cho tai khoan moi: ten ky o loi nhan, khong co thi phan truoc @ cua email. */
const nameFor = (hint: string, email: string) => {
  const n = hint.trim().replace(/\s+/g, ' ').slice(0, 40);
  return n.length >= 2 ? n : email.split('@')[0].slice(0, 40).padEnd(2, '_');
};

export function EmailVerify({email, onEmail, user, nameHint, ids, onVerified, onSwitch, id = 'f_email'}: {
  email: string;
  onEmail: (v: string) => void;
  /** undefined = dang hoi server, null = chua dang nhap */
  user: User | null | undefined;
  /** Ten de dat cho tai khoan moi (vd o "Ky ten") */
  nameHint: string;
  /** Bai da tao tren trinh duyet nay (gom vao tai khoan khi xac minh) */
  ids: string[];
  onVerified: (u: User) => void;
  /** Dang xuat, giu nguyen trang de xac minh email khac */
  onSwitch: () => void;
  id?: string;
}) {
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | undefined>();
  const [known, setKnown] = useState(true);
  const [accept, setAccept] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const human = useRef<TurnstileHandle>(null);

  const wait = Math.max(0, RESEND_S - Math.floor((now - sentAt) / 1000));
  useEffect(() => {
    if (!sentAt || wait === 0) return;
    const t = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(t);
  }, [sentAt, now]);

  // Enter trong o email/ma: gui ma / xac nhan, khong chuyen chuong
  const onKey = (fn: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  const clean = email.trim().toLowerCase();
  const send = async () => {
    if (busy || !EMAIL_PATTERN.test(clean) || (sentTo === clean && wait > 0)) return;
    setBusy(true);
    setErr('');
    try {
      const r = await sendCode(clean, (await human.current?.take()) ?? '');
      setSentTo(clean);
      setDevCode(r.devCode);
      setKnown(r.known);
      setCode('');
      setSentAt(Date.now());
      setNow(Date.now());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (busy || code.replace(/\D/g, '').length !== 6) return;
    if (!known && !accept) return setErr('Hãy đồng ý Điều kiện sử dụng và Chính sách bảo mật để tạo tài khoản.');
    setBusy(true);
    setErr('');
    try {
      const u = await verifyCode({email: sentTo, code: code.replace(/\D/g, ''), name: nameFor(nameHint, sentTo), remember: true, ids, accept: known ? undefined : accept});
      try {
        localStorage.setItem(LAST_KEY, sentTo);
      } catch {
        /* trinh duyet chan luu */
      }
      setSentTo('');
      setCode('');
      onEmail(u.email);
      onVerified(u);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSentTo('');
    setCode('');
    setErr('');
  };

  if (user) {
    return (
      <>
        <div className="em-row">
          <div className="em-box locked">
            <input id={id} type="email" value={user.email} readOnly />
            <span className="em-ok">✓ Đã xác minh</span>
          </div>
        </div>
        <p className="em-note">
          Muốn nhận bằng email khác?{' '}
          <button type="button" className="em-link" onClick={onSwitch}>Đổi email</button>
        </p>
      </>
    );
  }

  const isSent = !!sentTo && sentTo === clean;
  return (
    <>
      <div className="em-row">
        <div className="em-box">
          <input
            id={id}
            type="email"
            value={email}
            onChange={e => {
              onEmail(e.target.value);
              setErr('');
            }}
            onKeyDown={onKey(() => void send())}
            placeholder="ban@email.com"
            autoComplete="email"
          />
          <button type="button" className="em-send" disabled={busy || !EMAIL_PATTERN.test(clean) || isSent} onClick={() => void send()}>
            {isSent ? 'Đã gửi' : busy ? 'Đang gửi…' : 'Gửi mã →'}
          </button>
        </div>
        {isSent && (
          <div className={err ? 'code-box bad' : 'code-box'}>
            <p>
              Nhập mã 6 số gửi tới <b>{sentTo}</b>
            </p>
            <div className="code-in">
              <input
                aria-label="Mã 6 số"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={onKey(() => void verify())}
                placeholder="••••••"
                autoFocus
              />
              <button type="button" disabled={busy || code.length !== 6} onClick={() => void verify()}>
                {busy ? '…' : 'Xác nhận'}
              </button>
            </div>
            {!known && <SignupConsent checked={accept} onChange={setAccept} />}
            {devCode && <p className="code-demo">Mã demo: {devCode}</p>}
            {err && <p className="cerr" role="alert">{err}</p>}
            <div className="code-links">
              <button type="button" className="em-link" onClick={reset}>Đổi email</button>
              {wait > 0 ? <span>Gửi lại sau {wait}s</span> : <button type="button" className="em-link" onClick={() => void send()}>Gửi lại mã</button>}
            </div>
          </div>
        )}
      </div>
      {!isSent && err && <p className="cerr em-err" role="alert">{err}</p>}
      <Turnstile ref={human} action="send-code" />
    </>
  );
}
