// Tab "Du lieu & quyen rieng tu" trong trang tai khoan (mockups/du-lieu-ca-nhan.html): ho so + nhat ky, dong y + lich su,
// tai ban sao du lieu, xoa tai khoan. Doi email / tai du lieu / xoa tai khoan xac nhan bang ma 6 so qua email.
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {DELETE_GRACE_DAYS, EXPORT_TTL_HOURS, INACTIVE_DAYS, PROCESSORS, type PrivacyView} from '../shared/privacy';
import {acceptTerms, cancelDelete, confirmEmailChange, createExport, fetchPrivacy, isEmail, normEmail, privacyCode, rename, requestDelete, savePhone, type User} from './account';
import {policyHref} from './policies';

const day = (ms: number) => new Date(ms).toLocaleDateString('vi-VN');
const p2 = (n: number) => String(n).padStart(2, '0');
const when = (ms: number) => {
  const d = new Date(ms);
  const y = d.getFullYear() === new Date().getFullYear() ? '' : `/${d.getFullYear()}`;
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}${y} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const LOG_LABEL: Record<string, (o: string | null, n: string | null) => string> = {
  name: (o, n) => `Đổi tên hiển thị: “${o ?? ''}” → “${n ?? ''}”`,
  email: (o, n) => `Đổi email: ${o ?? ''} → ${n ?? ''} (đã xác minh mã)`,
  phone: (o, n) => (n ? `${o ? 'Đổi' : 'Thêm'} số Zalo: ${n}` : 'Xoá số Zalo'),
  export: () => 'Tạo bản sao dữ liệu',
  delete_request: (_o, n) => `Yêu cầu xoá tài khoản (xoá hẳn ngày ${n ?? ''})`,
  delete_cancel: () => 'Huỷ yêu cầu xoá tài khoản',
};

type Flow = {purpose: 'email' | 'export' | 'delete'; step: 'intro' | 'code'; to?: string; devCode?: string; newEmail?: string};

/** Hop thoai nhap ma 6 so cho mot thao tac. */
function CodeDialog({flow, title, children, danger, confirmLabel, needConfirm, onCancel, onDone, onResend}: {
  flow: Flow;
  title: [string, string];
  children?: React.ReactNode;
  danger?: boolean;
  confirmLabel: string;
  needConfirm?: string;
  onCancel: () => void;
  onDone: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [ok, setOk] = useState(!needConfirm);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentAt, setSentAt] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const left = Math.max(0, 30 - Math.floor((now - sentAt) / 1000));
  useEffect(() => {
    if (!left) return;
    const t = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(t);
  }, [now, sentAt]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return setErr('Mã gồm 6 chữ số.');
    if (!ok) return setErr('Hãy tích ô xác nhận.');
    setBusy(true);
    setErr('');
    try {
      await onDone(code);
    } catch (e2) {
      setErr(errText(e2));
      setBusy(false);
    }
  };
  return (
    <div className="gate v32 pvd" role="dialog" aria-modal="true" aria-label={title.join('')}>
      <div className={danger ? 'gcard bad' : 'gcard'}>
        <button className="gx" type="button" aria-label="Đóng" onClick={onCancel}>
          ✕
        </button>
        <h2>
          {title[0]}
          <em>{title[1]}</em>
        </h2>
        {children}
        <p className="gs">
          Mã 6 số vừa gửi tới <b>{flow.to}</b>. Mã có hiệu lực trong 10 phút.
        </p>
        {flow.devCode && (
          <div className="mailbox" aria-live="polite">
            <small>HỘP THƯ DEMO · bản chính thức gửi mã qua email thật</small>
            <b>
              Mã xác nhận Solsong: <span className="code">{flow.devCode}</span>
            </b>
          </div>
        )}
        <form onSubmit={submit} noValidate>
          <input
            className="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="••••••"
            aria-label="Mã 6 số"
            value={code}
            autoFocus
            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          {needConfirm && (
            <label className="gchk pv-ck">
              <input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> {needConfirm}
            </label>
          )}
          <div className="cerr">{err}</div>
          <div className="pv-acts">
            <button className="btn ghost" type="button" onClick={onCancel}>
              Huỷ
            </button>
            <button className={danger ? 'btn badf' : 'btn primary'} type="submit" disabled={busy}>
              {busy ? 'Đang xử lý…' : confirmLabel}
            </button>
          </div>
        </form>
        <p className="tiny">
          <button
            className="linkish"
            type="button"
            disabled={!!left || busy}
            onClick={() =>
              void onResend().then(
                () => (setSentAt(Date.now()), setNow(Date.now())),
                e => setErr(errText(e)),
              )
            }>
            {left ? `Gửi lại mã sau ${left}s` : 'Gửi lại mã'}
          </button>
        </p>
      </div>
    </div>
  );
}

export function PrivacyTab({user, onUser}: {user: User; onUser: (u: User) => void}) {
  const [pv, setPv] = useState<PrivacyView | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<'name' | 'phone' | 'email' | null>(null);
  const [val, setVal] = useState('');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [exp, setExp] = useState<{url: string; expiresAt: number} | null>(null);
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  const load = () =>
    fetchPrivacy().then(
      v => (setPv(v), setErr('')),
      e => setErr(errText(e)),
    );
  useEffect(() => {
    void load();
  }, [user.email, user.deleteAt, user.termsOk]);

  const startEdit = (k: 'name' | 'phone' | 'email') => {
    setEdit(k);
    setErr('');
    setVal(k === 'name' ? user.name : k === 'phone' ? pv?.phone ?? '' : '');
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (edit === 'name') {
        onUser(await rename(val.trim().replace(/\s+/g, ' ')));
        await load();
      } else if (edit === 'phone') {
        setPv(await savePhone(val.trim()));
        onUser({...user, phone: val.trim() || null});
      } else if (edit === 'email') {
        const em = normEmail(val);
        if (!isEmail(em)) throw new Error('Email mới chưa đúng định dạng.');
        const r = await privacyCode('email', em);
        setFlow({purpose: 'email', step: 'code', to: r.to, devCode: r.devCode, newEmail: em});
      }
      setEdit(null);
    } catch (e2) {
      setErr(errText(e2));
    } finally {
      setBusy(false);
    }
  };

  const begin = async (purpose: 'export' | 'delete') => {
    setErr('');
    if (purpose === 'delete') return setFlow({purpose, step: 'intro'});
    setBusy(true);
    try {
      const r = await privacyCode(purpose);
      setFlow({purpose, step: 'code', to: r.to, devCode: r.devCode});
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!flow) return;
    const r = await privacyCode(flow.purpose, flow.newEmail);
    setFlow({...flow, to: r.to, devCode: r.devCode});
  };

  const termsRow = pv?.consents.find(c => c.item === 'terms' && c.granted);
  const pending = user.deleteAt ?? pv?.deleteAt ?? null;

  return (
    <div className="pv" ref={top}>
      {err && !flow && <p className="note pv-err">{err}</p>}

      <div className="pv-card">
        <p className="k">HỒ SƠ CÁ NHÂN</p>
        <h3>Thông tin Solsong đang lưu về bạn</h3>
        <p className="d">Bạn tự sửa được. Đổi email cần mã xác minh gửi tới email mới.</p>
        {(['name', 'email', 'phone'] as const).map(k => (
          <div className="pv-f" key={k}>
            <span>{k === 'name' ? 'Tên hiển thị' : k === 'email' ? 'Email' : 'Số Zalo'}</span>
            {edit === k ? (
              <form className="pv-ed" onSubmit={saveEdit}>
                <input
                  autoFocus
                  type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'}
                  inputMode={k === 'phone' ? 'tel' : undefined}
                  maxLength={k === 'name' ? 40 : 120}
                  placeholder={k === 'email' ? 'Email mới' : k === 'phone' ? 'Ví dụ 0912345678 (để trống để xoá)' : ''}
                  value={val}
                  onChange={e => setVal(e.target.value)}
                />
                <button className="btn primary sm" type="submit" disabled={busy}>
                  {k === 'email' ? 'Gửi mã' : 'Lưu'}
                </button>
                <button className="lk" type="button" onClick={() => setEdit(null)}>
                  Huỷ
                </button>
              </form>
            ) : (
              <>
                {k === 'name' && <b>{user.name}</b>}
                {k === 'email' && (
                  <b>
                    {user.email}
                    <small>Dùng để đăng nhập và nhận bài hát</small>
                  </b>
                )}
                {k === 'phone' && (pv?.phone ? <b>{pv.phone}<small>Tuỳ chọn</small></b> : <b className="muted">Chưa có (tuỳ chọn)</b>)}
                <button className="lk" type="button" disabled={!!pending} onClick={() => startEdit(k)}>
                  {k === 'name' ? 'Sửa' : k === 'email' ? 'Đổi email' : pv?.phone ? 'Sửa' : 'Thêm'}
                </button>
              </>
            )}
          </div>
        ))}
        <div className="pv-f">
          <span>Tham gia</span>
          <b>{day(pv?.createdAt ?? user.createdAt)}</b>
          <span />
        </div>
        {pv?.lastLoginAt && (
          <div className="pv-f">
            <span>Đăng nhập gần nhất</span>
            <b>{when(pv.lastLoginAt)}</b>
            <span />
          </div>
        )}
        <details className="pv-log">
          <summary>Lịch sử thay đổi hồ sơ</summary>
          {pv && !pv.log.length && <p className="pv-none">Chưa có thay đổi nào.</p>}
          <table>
            <tbody>
              {pv?.log.map((l, i) => (
                <tr key={i}>
                  <td>{when(l.at)}</td>
                  <td>{(LOG_LABEL[l.action] ?? (() => l.action))(l.oldValue, l.newValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      <div className="pv-card">
        <p className="k">SỰ ĐỒNG Ý</p>
        <h3>Bạn đã đồng ý những gì</h3>
        <p className="d">
          Solsong chỉ dùng dữ liệu của bạn để tạo, lưu và gửi bài hát, xử lý thanh toán và hỗ trợ bạn; không dùng câu chuyện, bài hát hay ảnh của bạn để quảng cáo.
        </p>
        <div className="tg">
          <b>
            <a href={policyHref('dieu-kien-dich-vu')} target="_blank" rel="noopener">
              Điều kiện sử dụng
            </a>{' '}
            &amp;{' '}
            <a href={policyHref('chinh-sach-bao-mat')} target="_blank" rel="noopener">
              Chính sách bảo mật
            </a>
          </b>
          <span className="lock">Bắt buộc</span>
          <small>
            {pv?.termsVersion ? `Đồng ý bản cập nhật ${pv.termsVersion}${pv.termsAt ? ` · ngày ${day(pv.termsAt)}` : ''}.` : 'Chưa ghi nhận.'} Muốn rút lại đồng ý, hãy xoá tài khoản ở dưới.
          </small>
        </div>
        <div className="pv-proc">
          <small>Bên nhận dữ liệu để cung cấp dịch vụ:</small>
          <ul>
            {PROCESSORS.map(p => (
              <li key={p.name}>
                <b>{p.name}</b>: {p.role}
              </li>
            ))}
          </ul>
        </div>
        <details className="pv-log">
          <summary>Lịch sử đồng ý (thời gian, phiên bản, thiết bị)</summary>
          {pv && !pv.consents.length && <p className="pv-none">Chưa có bản ghi (tài khoản tạo trước khi có tính năng này).</p>}
          <table>
            <tbody>
              {pv?.consents.map((c, i) => (
                <tr key={i}>
                  <td>{when(c.at)}</td>
                  <td>
                    {c.granted ? 'Đồng ý' : 'Rút lại'} Điều khoản &amp; Chính sách bảo mật bản {c.version}
                    {c.device ? ` · ${c.device}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        {!termsRow && pv && !user.termsOk && (
          <button className="btn primary sm" type="button" onClick={() => void acceptTerms().then(() => (onUser({...user, termsOk: true}), load()))}>
            Đồng ý Điều khoản &amp; Chính sách
          </button>
        )}
      </div>

      <div className="pv-card">
        <p className="k">TẢI DỮ LIỆU CỦA TÔI</p>
        <h3>Nhận một bản sao mọi thứ</h3>
        <p className="d">
          Một file <b>.zip</b> gồm các file máy đọc được, mở bằng Excel hoặc trình soạn thảo:
        </p>
        <ul className="pv-list">
          <li>
            <code>ho-so.json</code> hồ sơ, đăng nhập
          </li>
          <li>
            <code>dong-y.csv</code> lịch sử đồng ý
          </li>
          <li>
            <code>bai-hat.csv</code> mọi bài, ngày tạo, trạng thái
          </li>
          <li>
            <code>cau-chuyen/</code> câu trả lời bảng hỏi, lời bài
          </li>
          <li>
            <code>thanh-toan.csv</code> giao dịch
          </li>
          <li>
            <code>tro-chuyen.json</code> tin nhắn bạn gửi
          </li>
          <li>
            <code>khieu-nai.csv</code> khiếu nại đã gửi
          </li>
          <li>
            <code>nhac/</code> file nhạc các bài đã mua
          </li>
        </ul>
        {exp ? (
          <div className="state ok">
            <span className="ic">✅</span>
            <div>
              <b>Bản sao đã sẵn sàng</b>
              <small>Link cũng đã gửi qua email · hết hạn {when(exp.expiresAt)}</small>
            </div>
            <a className="btn primary sm" href={exp.url} download>
              Tải về
            </a>
          </div>
        ) : (
          <div className="pv-acts left">
            <button className="btn primary sm" type="button" disabled={busy} onClick={() => void begin('export')}>
              Tải dữ liệu của tôi
            </button>
            <small>
              Xác nhận bằng mã email · link tải dùng được {EXPORT_TTL_HOURS} giờ
              {pv?.lastExport && pv.lastExport.expiresAt > Date.now() ? ` · bản gần nhất đã gửi email lúc ${when(pv.lastExport.createdAt)}` : ''}
            </small>
          </div>
        )}
      </div>

      <div className="pv-card danger">
        <p className="k">XOÁ TÀI KHOẢN</p>
        <h3>Xoá tài khoản và dữ liệu</h3>
        {pending ? (
          <p className="d">
            Tài khoản sẽ được xoá hẳn vào <b>{day(pending)}</b>. Bạn có thể huỷ trước ngày đó.
          </p>
        ) : (
          <>
            <p className="d">
              Tài khoản bị khoá ngay và xoá hẳn sau <b>{DELETE_GRACE_DAYS} ngày</b>. Trong {DELETE_GRACE_DAYS} ngày đó, bạn đăng nhập lại và bấm huỷ là giữ được. Nên tải dữ liệu về trước.
            </p>
            <div className="pv-acts left">
              <button className="btn bad sm" type="button" onClick={() => void begin('delete')}>
                Xoá tài khoản…
              </button>
            </div>
          </>
        )}
      </div>

      <div className="pv-card full pv-foot">
        <p className="d">
          🕰 <b>Tài khoản không dùng sẽ tự xoá:</b> nếu bạn không đăng nhập hay dùng Solsong trong {INACTIVE_DAYS / 30.4 > 11 ? '12 tháng' : `${INACTIVE_DAYS} ngày`}, Solsong gửi email nhắc trước 30 ngày và
          trước 7 ngày, sau đó xoá như khi bạn tự xoá tài khoản. Hồ sơ giao dịch được giữ theo thời hạn pháp luật yêu cầu. Chi tiết ở{' '}
          <a href={policyHref('chinh-sach-bao-mat')} target="_blank" rel="noopener">
            Chính sách bảo mật
          </a>{' '}
          · Hỏi về dữ liệu cá nhân: <a href="mailto:hello@solyc.net">hello@solyc.net</a>.
        </p>
      </div>

      {flow?.purpose === 'delete' && flow.step === 'intro' && (
        <div className="gate v32 pvd" role="dialog" aria-modal="true" aria-label="Xoá tài khoản">
          <div className="gcard bad">
            <button className="gx" type="button" aria-label="Đóng" onClick={() => setFlow(null)}>
              ✕
            </button>
            <p className="gk">XOÁ TÀI KHOẢN · 1/2</p>
            <h2>
              Bạn sắp <em>xoá tài khoản</em>
            </h2>
            <ul className="pv-cons">
              <li>
                <b>
                  {pv?.counts.songs ?? 0} bài đã mua và {pv?.counts.drafts ?? 0} bản nháp
                </b>{' '}
                sẽ bị xoá, kể cả file nhạc và video.
              </li>
              <li>
                <b>Link chia sẻ</b> ngừng phát ngay: người nhận sẽ không nghe được nữa.
              </li>
              <li>Tin nhắn trong Trò chuyện và mẫu giọng của bạn bị xoá.</li>
              <li>
                Giao dịch thanh toán được giữ ở dạng ẩn danh theo quy định kế toán. Xoá tài khoản không phải yêu cầu hoàn tiền (xem{' '}
                <a href={policyHref('cung-cap-dich-vu-va-hoan-tien')} target="_blank" rel="noopener">
                  chính sách hoàn tiền
                </a>
                ).
              </li>
              <li>
                Bạn có <b>{DELETE_GRACE_DAYS} ngày</b> để đổi ý.
              </li>
            </ul>
            <div className="cerr">{err}</div>
            <div className="pv-acts">
              <button className="btn ghost" type="button" onClick={() => setFlow(null)}>
                Giữ tài khoản
              </button>
              <button
                className="btn badf"
                type="button"
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  privacyCode('delete').then(
                    r => (setFlow({purpose: 'delete', step: 'code', to: r.to, devCode: r.devCode}), setBusy(false)),
                    e => (setErr(errText(e)), setBusy(false)),
                  );
                }}>
                {busy ? 'Đang gửi mã…' : 'Tiếp tục'}
              </button>
            </div>
          </div>
        </div>
      )}
      {flow?.purpose === 'delete' && flow.step === 'code' && (
        <CodeDialog
          flow={flow}
          danger
          title={['Nhập mã ', 'để xoá tài khoản']}
          confirmLabel="Xoá tài khoản"
          needConfirm={`Tôi hiểu bài hát và link chia sẻ sẽ ngừng hoạt động, và tài khoản bị xoá hẳn sau ${DELETE_GRACE_DAYS} ngày.`}
          onCancel={() => setFlow(null)}
          onResend={resend}
          onDone={async code => {
            const at = await requestDelete(code);
            setFlow(null);
            onUser({...user, deleteAt: at});
            top.current?.scrollIntoView({behavior: 'smooth'});
          }}
        />
      )}
      {flow?.purpose === 'export' && (
        <CodeDialog
          flow={flow}
          title={['Xác nhận ', 'là bạn']}
          confirmLabel="Xác nhận & tạo bản sao"
          onCancel={() => setFlow(null)}
          onResend={resend}
          onDone={async code => {
            const r = await createExport(code);
            setExp(r);
            setFlow(null);
            void load();
          }}>
          <p className="gs">Bản sao dữ liệu sẽ được tạo ngay và gửi link tải qua email.</p>
        </CodeDialog>
      )}
      {flow?.purpose === 'email' && (
        <CodeDialog
          flow={flow}
          title={['Xác minh ', 'email mới']}
          confirmLabel="Đổi email"
          onCancel={() => setFlow(null)}
          onResend={resend}
          onDone={async code => {
            await confirmEmailChange(code, flow.newEmail!);
            setFlow(null);
            onUser({...user, email: flow.newEmail!});
          }}>
          <p className="gs">Sau khi đổi, bạn đăng nhập và nhận bài hát bằng email mới. Email cũ sẽ nhận một thông báo.</p>
        </CodeDialog>
      )}
    </div>
  );
}

/** Dai do o dau trang tai khoan khi dang cho xoa. */
export function DeleteBanner({user, onUser}: {user: User; onUser: (u: User) => void}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!user.deleteAt) return null;
  return (
    <div className="pv-banner" role="alert">
      <span aria-hidden="true">🗑</span>
      <div>
        <b>Tài khoản đang chờ xoá</b>
        <br />
        Sẽ xoá hẳn vào <b>{day(user.deleteAt)}</b>. Bài hát và link chia sẻ đang tạm ngừng; không tạo được bài mới cho tới khi huỷ.
        {err && <span className="cerr"> {err}</span>}
      </div>
      <button
        className="btn primary sm"
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          cancelDelete().then(
            () => (onUser({...user, deleteAt: null}), setBusy(false)),
            e => (setErr(errText(e)), setBusy(false)),
          );
        }}>
        Huỷ xoá, giữ tài khoản
      </button>
    </div>
  );
}

/** Tai khoan cu (truoc khi co tinh nang dong y) hoac chinh sach doi phien ban: dong y mot lan. */
export function TermsPrompt({user, onUser}: {user: User; onUser: (u: User) => void}) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="gate v32" role="dialog" aria-modal="true" aria-label="Điều khoản Solsong">
      <div className="gcard">
        <p className="gk">CẬP NHẬT ĐIỀU KHOẢN</p>
        <h2>
          Solsong đã có <em>chính sách mới</em>
        </h2>
        <p className="gs">Để tiếp tục dùng tài khoản {user.email}, hãy đọc và đồng ý Điều kiện sử dụng và Chính sách bảo mật.</p>
        <div className="pur">
          <b>Solsong dùng dữ liệu của bạn để:</b> tạo bài hát từ câu chuyện bạn kể, gửi bài và mã đăng nhập qua email, xử lý thanh toán. Nội dung bạn nhập khi tạo bài được gửi cho Suno, Higgsfield và ChatGPT để viết lời, phổ nhạc và tạo hình; email, số Zalo và ảnh không được gửi đi.
        </div>
        <label className="gchk cons">
          <input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />{' '}
          <span>
            Tôi đồng ý với{' '}
            <a href={policyHref('dieu-kien-dich-vu')} target="_blank" rel="noopener">
              Điều kiện sử dụng
            </a>{' '}
            và{' '}
            <a href={policyHref('chinh-sach-bao-mat')} target="_blank" rel="noopener">
              Chính sách bảo mật
            </a>{' '}
            của Solsong.
          </span>
        </label>
        <div className="cerr">{err}</div>
        <button
          className="btn primary big"
          type="button"
          style={{width: '100%'}}
          disabled={!ok || busy}
          onClick={() => {
            setBusy(true);
            acceptTerms().then(
              () => onUser({...user, termsOk: true}),
              e => (setErr(errText(e)), setBusy(false)),
            );
          }}>
          Đồng ý &amp; tiếp tục
        </button>
      </div>
    </div>
  );
}

/** O dong y khi tao tai khoan moi (Gate, xac minh email trong bang hoi). */
export function SignupConsent({checked, onChange}: {checked: boolean; onChange: (v: boolean) => void}) {
  return (
    <div className="pv-signup">
      <div className="pur">
        <b>Solsong dùng dữ liệu của bạn để:</b> tạo bài hát từ câu chuyện bạn kể, gửi bài và mã qua email, xử lý thanh toán. Nội dung bạn nhập khi tạo bài được gửi cho Suno, Higgsfield và ChatGPT; không bán dữ liệu cho bên nào.
      </div>
      <label className="gchk cons">
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{' '}
        <span>
          Tôi đồng ý với{' '}
          <a href={policyHref('dieu-kien-dich-vu')} target="_blank" rel="noopener">
            Điều kiện sử dụng
          </a>{' '}
          và{' '}
          <a href={policyHref('chinh-sach-bao-mat')} target="_blank" rel="noopener">
            Chính sách bảo mật
          </a>{' '}
          của Solsong. <em>bắt buộc</em>
        </span>
      </label>
    </div>
  );
}
