import QRCode from 'qrcode';
import {type FormEvent, useEffect, useState} from 'react';
import {type Role, ROLES} from '../../shared/admin';
import {api, Err, Logo, useAction} from './ui';

type Enroll = {secret: string; uri: string} | null;

export function Login({onDone}: {onDone: () => void}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  /** null: dang hoi server; true: da qua Cloudflare Access, chi con ma ung dung; false: may dev, dung ma email. */
  const [gate, setGate] = useState<boolean | null>(null);
  const [mock, setMock] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [dev, setDev] = useState('');
  const [ticket, setTicket] = useState('');
  const [enroll, setEnroll] = useState<Enroll>(null);
  const [qr, setQr] = useState('');
  const {busy, error, run, setError} = useAction();

  const toTotp = async (r: {ticket: string; enroll: Enroll}) => {
    setTicket(r.ticket);
    setEnroll(r.enroll);
    setQr(r.enroll ? await QRCode.toDataURL(r.enroll.uri, {margin: 1, width: 380}) : '');
    setCode('');
    setStep(3);
  };
  useEffect(() => {
    void run(async () => {
      const r = await api<{email: null; mock?: boolean} | {email: string; ticket: string; enroll: Enroll}>('/login/start', {});
      if (r.email === null) return r.mock ? setMock(true) : setGate(false);
      setEmail(r.email);
      await toTotp(r);
      setGate(true);
    });
  }, []);

  const send = async () => {
    const r = await api<{devCode?: string}>('/login/code', {email});
    setDev(r.devCode ?? '');
    setCode('');
    setStep(2);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (step === 1) return send();
      if (step === 2) {
        return toTotp(await api<{ticket: string; enroll: Enroll}>('/login/verify', {email, code}));
      }
      await api('/login/totp', {email, ticket, code});
      onDone();
    });
  };
  const restart = () => {
    setStep(1);
    setCode('');
    setError('');
  };
  if (mock) return <MockLogin onDone={onDone} />;
  return (
    <section className="login">
      <form className="lbox" onSubmit={submit}>
        <Logo />
        <h1>Đăng nhập nhân viên</h1>
        <p>Chỉ dành cho tài khoản nhân viên được cấp. Tài khoản khách không vào được đây, kể cả cùng email.</p>
        {gate === null && !error && <p>Đang kiểm tra email…</p>}
        {gate !== null && <>
        <div className="lsteps">{(gate ? ['1 · Email ✓', '2 · Mã ứng dụng'] : ['1 · Email', '2 · Mã email', '3 · Mã ứng dụng']).map((l, i) => <span key={l} className={i < step ? 'on' : ''}>{l}</span>)}</div>
        <label htmlFor="em">Email công việc</label>
        <input id="em" type="email" autoComplete="username" required value={email} disabled={step > 1} onChange={e => setEmail(e.target.value)} autoFocus />
        {step === 3 && enroll && (
          <>
            <label>Lần đầu: quét mã này bằng ứng dụng xác thực</label>
            <img className="qr" src={qr} alt="Mã QR kích hoạt ứng dụng xác thực" />
            <div className="secret">Không quét được thì nhập tay: {enroll.secret}</div>
          </>
        )}
        {step > 1 && (
          <>
            <label htmlFor="otp">{step === 2 ? 'Mã 6 số đã gửi tới email' : 'Mã 6 số trên ứng dụng xác thực'}</label>
            <input key={step} id="otp" className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" required value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
            {step === 2 && dev && <div className="secret">Mã demo: {dev}</div>}
          </>
        )}
        </>}
        {error && <div style={{marginTop: 12}}><Err text={error} /></div>}
        {gate === null && error && <button type="button" className="btn pri" onClick={() => location.reload()}>Tải lại trang</button>}
        {gate !== null && <button className="btn pri" disabled={busy || (step > 1 && code.length < 6)}>{busy ? 'Đang kiểm tra…' : step === 1 ? 'Gửi mã' : step === 2 ? 'Tiếp tục' : 'Đăng nhập'}</button>}
        <div className="lfoot">
          {step === 2 && <>Không thấy mã? Kiểm tra hộp thư rác, hoặc <button type="button" className="link" onClick={() => void run(send)}>gửi lại sau 30 giây</button>.<br /></>}
          {gate !== false && <><a className="link" href="/cdn-cgi/access/logout">Dùng email khác</a><br /></>}
          {gate === false && step > 1 && <><button type="button" className="link" onClick={restart}>Dùng email khác</button><br /></>}
          Phiên hết hạn sau 8 giờ.
        </div>
      </form>
    </section>
  );
}

/** Chi ban thu v1: chon vai tro la vao. */
function MockLogin({onDone}: {onDone: () => void}) {
  const [role, setRole] = useState<Role>('QV');
  const [person, setPerson] = useState<1 | 2>(1);
  const {busy, error, run} = useAction();
  return (
    <section className="login">
      <form className="lbox" onSubmit={e => { e.preventDefault(); void run(async () => { await api('/login/mock', {role, person}); onDone(); }); }}>
        <Logo />
        <h1>Đăng nhập giả lập</h1>
        <p>Bản thử: chọn vai trò rồi vào, không cần mã. Trang này không gửi email thật.</p>
        <label htmlFor="mr">Vai trò</label>
        <select id="mr" value={role} onChange={e => setRole(e.target.value as Role)}>
          {(Object.keys(ROLES) as Role[]).map(k => <option key={k} value={k}>{ROLES[k].label} · {ROLES[k].dept}</option>)}
        </select>
        <label htmlFor="mp">Người thử</label>
        <select id="mp" value={person} onChange={e => setPerson(e.target.value === '2' ? 2 : 1)}>
          <option value={1}>Người thử 1</option>
          <option value={2}>Người thử 2 (để duyệt việc người 1 lập)</option>
        </select>
        {error && <div style={{marginTop: 12}}><Err text={error} /></div>}
        <button className="btn pri" disabled={busy}>{busy ? 'Đang vào…' : 'Vào trang quản trị'}</button>
      </form>
    </section>
  );
}
