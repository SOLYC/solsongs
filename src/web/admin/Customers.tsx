import {useCallback, useEffect, useState} from 'react';
import {type CustomerDetail, type CustomerGroup, type CustomerList, GROUP} from '../../shared/admin';
import {api, B, Card, day, Empty, Err, go, KV, Loading, useAction, useLoad, vnd, when} from './ui';

const LOCKED = {tone: 'bad', text: 'Đã khoá'} as const;
const ACTIVE = {tone: 'ok', text: 'Hoạt động'} as const;

export function Customers() {
  const [typed, setTyped] = useState('');
  const [f, setF] = useState<{q: string; group: '' | CustomerGroup; status: '' | 'active' | 'locked'; page: number}>({q: '', group: '', status: '', page: 0});
  const [data, setData] = useState<CustomerList | null>(null);
  const act = useAction();
  const run = act.run;
  const load = useCallback(() => void run(async () => setData(await api<CustomerList>('/customers/search', f))), [f]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="card">
      <form className="filters" onSubmit={e => { e.preventDefault(); setF({q: typed.trim(), group: '', status: '', page: 0}); }}>
        <input className="wide" aria-label="Tìm khách" placeholder="Đúng email hoặc số điện thoại" value={typed} onChange={e => setTyped(e.target.value)} /><button className="btn" disabled={act.busy}>Tìm</button>
        {f.q ? <button type="button" className="link" onClick={() => { setTyped(''); setF({...f, q: ''}); }}>Bỏ tìm</button> : (
          <>
            <select aria-label="Nhóm khách" disabled={act.busy} value={f.group} onChange={e => setF({...f, group: e.target.value as CustomerGroup, page: 0})}><option value="">Mọi nhóm</option>{(['new', 'back', 'none'] as const).map(k => <option key={k} value={k}>{GROUP[k].text}</option>)}</select>
            <select aria-label="Trạng thái" disabled={act.busy} value={f.status} onChange={e => setF({...f, status: e.target.value as 'active', page: 0})}><option value="">Mọi trạng thái</option><option value="active">Hoạt động</option><option value="locked">Đã khoá</option></select>
          </>
        )}
        <span style={{marginLeft: 'auto', fontSize: 12.5, color: 'var(--muted)'}}>{data && `${data.total.toLocaleString('vi-VN')} khách`}</span>
      </form>
      <Err text={act.error} />
      {!data ? (act.error ? <button className="btn" onClick={load}>Thử lại</button> : <Empty>Đang tải…</Empty>) : !data.rows.length ? <Empty>{f.q ? 'Không có khách nào dùng đúng email hoặc số này.' : 'Không có khách nào.'}</Empty> : (
        <>
          <div className="tw"><table className="tbl">
            <thead><tr><th>Khách</th><th>Email</th><th>Nhóm</th><th className="num">Đơn đã trả</th><th className="num">Tổng chi</th><th>Trạng thái</th></tr></thead>
            <tbody>{data.rows.map(u => (
              <tr key={u.ref} className="click" onClick={() => go(`users/${u.ref}`)}>
                <td><a className="link" href={`#users/${u.ref}`} onClick={e => e.stopPropagation()}>{u.name}</a></td><td className="masked">{u.email}</td><td><B b={GROUP[u.group]} /></td><td className="num">{u.paidOrders}</td><td className="num">{vnd(u.total)}</td><td><B b={u.locked ? LOCKED : ACTIVE} /></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="pager"><span>Trang {data.page + 1} / {pages}</span><div className="row"><button className="btn" disabled={!data.page || act.busy} onClick={() => setF({...f, page: data.page - 1})}>‹ Trước</button><button className="btn" disabled={data.page + 1 >= pages || act.busy} onClick={() => setF({...f, page: data.page + 1})}>Sau ›</button></div></div>
        </>
      )}
      <div className="note">Mới: trả tiền một đơn. Quay lại: từ hai đơn trở lên. Email và số điện thoại được che; bấm Hiện trong hồ sơ thì xem được, và nhật ký ghi lại ai đã xem.</div>
    </div>
  );
}

function Hidden({customer, what, masked, can}: {customer: string; what: 'email' | 'phone'; masked: string; can: boolean}) {
  const [value, setValue] = useState('');
  const act = useAction();
  return (
    <>
      <span className={value ? '' : 'masked'}>{value || masked}</span>{' '}
      {can && !value && <button className="link" disabled={act.busy} onClick={() => act.run(async () => setValue((await api<{value: string}>(`/customers/${customer}/reveal`, {what})).value))}>Hiện</button>}
      <Err text={act.error} />
    </>
  );
}

export function Customer({id}: {id: string}) {
  const {data: u, error, reload, setData} = useLoad<CustomerDetail>(`/customers/${encodeURIComponent(id)}`);
  const act = useAction();
  const [reason, setReason] = useState('');
  const back = <a className="back" href="#users">‹ Danh sách khách hàng</a>;
  if (!u) return <>{back}<Loading error={error} reload={reload} /></>;
  const lock = (v: boolean) => act.run(async () => {
    setData(await api<CustomerDetail>(`/customers/${u.ref}/lock`, {lock: v, reason}));
    setReason('');
  });
  return (
    <>
      {back}
      <div className="card">
        <h2>{u.name} <B b={u.locked ? LOCKED : ACTIVE} /></h2>
        <div className="kpis" style={{marginTop: 8}}>
          {[[u.paidOrders, 'đơn đã trả'], [vnd(u.total), 'tổng chi'], [GROUP[u.group].text, 'nhóm khách'], [u.made, 'bài đã tạo']].map(([v, l]) => <div className="kpi" key={l}><div className="v">{v}</div><div className="l">{l}</div></div>)}
        </div>
        {u.lock && <div className="callout bad">Khoá lúc {when(u.lock.at)} bởi {u.lock.by}. Lý do: {u.lock.reason}</div>}
      </div>
      <div className="detail">
        <div className="col">
          <Card title="Lịch sử đơn hàng">
            {!u.orders.length ? <Empty>Khách chưa tạo bài nào.</Empty> : (
              <div className="tw"><table className="tbl">
                <thead><tr><th>Đơn</th><th>Lúc</th><th>Gói</th><th className="num">Đã trả</th><th>Trạng thái</th></tr></thead>
                <tbody>{u.orders.map(o => <tr key={o.id}><td className="mono">{o.open ? <a className="link mono" href={`#orders/${o.id}`}>{o.id}</a> : o.id}</td><td>{when(o.at)}</td><td>{o.products.join(', ') || '—'}</td><td className="num">{o.paid ? vnd(o.paid) : '—'}</td><td><B b={o.state} /></td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
          <Card title="Lịch sử thanh toán">
            {!u.payments.length ? <Empty>Chưa có giao dịch.</Empty> : (
              <div className="tw"><table className="tbl">
                <thead><tr><th>Mã giao dịch</th><th>Đơn</th><th>Lúc</th><th className="num">Số tiền</th><th>Trạng thái</th></tr></thead>
                <tbody>{u.payments.map(p => <tr key={p.ref}><td className="mono">{p.ref}</td><td className="mono">{p.orderId}</td><td>{when(p.at)}</td><td className="num">{vnd(p.amount)}</td><td><B b={p.status} /></td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
          <Card title="Lịch sử hỗ trợ">
            {!u.claims.length ? <Empty>Chưa gửi yêu cầu nào.</Empty> : <div className="tasks">{u.claims.map(k => <div className="task" key={k.id}><a className="link mono" href={`#claims/${k.id}`}>{k.id}</a><span>{k.issue}</span><B b={k.status} /><span /></div>)}</div>}
          </Card>
        </div>
        <div className="col">
          <Card title="Liên hệ"><div style={{marginTop: 8}}><KV rows={[
            ['Email', <Hidden key="e" customer={u.ref} what="email" masked={u.email} can={u.can.reveal} />],
            ['Điện thoại', u.phone ? <Hidden key="p" customer={u.ref} what="phone" masked={u.phone} can={u.can.reveal} /> : 'Chưa có'],
            ['Tham gia', day(u.createdAt)], ['Đăng nhập gần nhất', when(u.lastLoginAt)],
          ]} /></div></Card>
          {u.can.lock && (
            <Card title="Quản lý tài khoản">
              <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 8}}><input aria-label="Lý do" placeholder="Lý do (bắt buộc, không ghi email khách)" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
              <div className="row" style={{marginTop: 10}}>{u.locked
                ? <button className="btn ok" disabled={act.busy || reason.trim().length < 5} onClick={() => lock(false)}>Mở khoá</button>
                : <button className="btn bad" disabled={act.busy || reason.trim().length < 5} onClick={() => lock(true)}>Khoá tài khoản</button>}</div>
              <div className="note">{u.locked ? 'Mở khoá thì khách đăng nhập lại được.' : 'Khách bị đăng xuất và không đăng nhập lại được. Bài đã mua và link chia sẻ vẫn giữ nguyên.'}</div>
              <Err text={act.error} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
