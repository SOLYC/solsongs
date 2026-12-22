import QRCode from 'qrcode';
import {type FormEvent, useState} from 'react';
import {api, Err, Logo, useAction} from './ui';

type Enroll = {secret: string; uri: string} | null;

export function Login({onDone}: {onDone: () => void}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [dev, setDev] = useState('');
  const [noApp, setNoApp] = useState(false);
  const [ticket, setTicket] = useState('');
  const [enroll, setEnroll] = useState<Enroll>(null);
  const [qr, setQr] = useState('');
  const {busy, error, run, setError} = useAction();

  const send = async () => {
    const r = await api<{devCode?: string; noApp?: boolean}>('/login/code', {email});
    setDev(r.devCode ?? '');
    setNoApp(!!r.noApp);
    setCode('');
    setStep(2);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (step === 1) return send();
      if (step === 2) {
        const r = await api<{ok?: boolean; ticket: string; enroll: Enroll}>('/login/verify', {email, code});
        if (r.ok) return onDone();
        setTicket(r.ticket);
        setEnroll(r.enroll);
        setQr(r.enroll ? await QRCode.toDataURL(r.enroll.uri, {margin: 1, width: 380}) : '');
        setCode('');
        return setStep(3);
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
  return (
    <section className="login">
      <form className="lbox" onSubmit={submit}>
        <Logo />
        <h1>Đăng nhập nhân viên</h1>
        <p>Chỉ dành cho tài khoản nhân viên được cấp. Tài khoản khách không vào được đây, kể cả cùng email.</p>
        <div className="lsteps">{['1 · Email', '2 · Mã email', '3 · Mã ứng dụng'].slice(0, noApp ? 2 : 3).map((l, i) => <span key={l} className={i < step ? 'on' : ''}>{l}</span>)}</div>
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
        {error && <div style={{marginTop: 12}}><Err text={error} /></div>}
        <button className="btn pri" disabled={busy || (step > 1 && code.length < 6)}>{busy ? 'Đang kiểm tra…' : step === 1 ? 'Gửi mã' : step === 2 ? 'Tiếp tục' : 'Đăng nhập'}</button>
        <div className="lfoot">
          {step === 2 && <>Không thấy mã? Kiểm tra hộp thư rác, hoặc <button type="button" className="link" onClick={() => void run(send)}>gửi lại sau 30 giây</button>.<br /></>}
          {step > 1 && <><button type="button" className="link" onClick={restart}>Dùng email khác</button><br /></>}
          Phiên hết hạn sau 8 giờ.
        </div>
      </form>
    </section>
  );
}
