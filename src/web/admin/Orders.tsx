import {useState} from 'react';
import type {Me, OrderDetail, OrderListRow} from '../../shared/admin';
import {ago, api, B, can, Card, Empty, Err, go, KV, Loading, useAction, useLoad, vnd, when} from './ui';

const PRODUCTS = [['song', 'Cơ bản'], ['download', 'Tải chất lượng cao'], ['acoustic', 'Acoustic'], ['karaoke', 'Karaoke'], ['slideshow', 'Video ảnh'], ['sing', 'Video bạn hát']];
const PAY = [['PAID', 'Đã thu'], ['PENDING', 'Chờ cổng'], ['FAILED', 'Thất bại'], ['REVIEW_REQUIRED', 'Cần đối soát'], ['REFUND_PENDING', 'Đang hoàn'], ['REFUNDED', 'Đã hoàn']];

export function Orders({me, query}: {me: Me; query: URLSearchParams}) {
  const {data, error, reload} = useLoad<{rows: OrderListRow[]; total: number; page: number; pageSize: number}>(`/orders?${query}`);
  const set = (k: string, v: string) => {
    const q = new URLSearchParams(query);
    if (v) q.set(k, v);
    else q.delete(k);
    if (k !== 'page') q.delete('page');
    go(`orders?${q}`);
  };
  const q = query.get('q');
  const page = data?.page ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="card">
      <div className="filters">
        {q ? <span>Kết quả cho <span className="mono">{q}</span> <button className="link" onClick={() => go('orders')}>Bỏ tìm</button></span> : (
          <>
            <select aria-label="Trạng thái giao" value={query.get('f') ?? 'all'} onChange={e => set('f', e.target.value)}>
              <option value="all">Tất cả trạng thái giao</option><option value="undelivered">Đã trả, chưa nhận</option><option value="making">Đang tạo</option><option value="failed">Lỗi tạo</option><option value="delivered">Giao đủ</option>
            </select>
            <select aria-label="Gói" value={query.get('p') ?? ''} onChange={e => set('p', e.target.value)}><option value="">Mọi gói</option>{PRODUCTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select aria-label="Thanh toán" value={query.get('pay') ?? ''} onChange={e => set('pay', e.target.value)}><option value="">Thanh toán: tất cả</option>{PAY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </>
        )}
        <span style={{marginLeft: 'auto', fontSize: 12.5, color: 'var(--muted)'}}>{data ? `${data.total.toLocaleString('vi-VN')} đơn · ` : ''}không hiện tên, lời bài hay câu chuyện của khách</span>
      </div>
      <Err text={error} />
      {!data ? (error ? <button className="btn" onClick={reload}>Thử lại</button> : <Empty>Đang tải…</Empty>) : !data.rows.length ? <Empty>{me.role === 'VH' ? 'Chưa có đơn nào được giao cho bạn ở mục này.' : me.role === 'CS' ? 'Chỉ thấy đơn gắn với khiếu nại bạn đang phụ trách.' : 'Không có đơn nào.'}</Empty> : (
        <>
          <div className="tw">
            <table className="tbl">
              <thead><tr><th>Mã đơn</th><th>Tạo lúc</th><th>Khách</th><th>Gói đã mua</th><th>Thanh toán</th>{me.role !== 'TC' && <th>Sản xuất</th>}<th>Giao</th><th>Phụ trách</th><th className="num">Chờ</th></tr></thead>
              <tbody>
                {data.rows.map(o => (
                  <tr key={o.id} className="click" onClick={() => go(`orders/${o.id}`)}>
                    <td><a className="link mono" href={`#orders/${o.id}`} onClick={e => e.stopPropagation()}>{o.id}</a></td><td>{when(o.createdAt)}</td><td className="masked">{o.customer}</td><td>{o.products.join(', ') || '—'}</td><td><B b={o.pay} /></td>
                    {me.role !== 'TC' && <td>{o.make && <B b={o.make} />}</td>}<td><B b={o.deliver} /></td><td>{o.assignee ?? '—'}</td><td className="num">{o.waitingSince ? ago(o.waitingSince) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager"><span>Trang {page + 1} / {pages}</span><div className="row"><button className="btn" disabled={!page} onClick={() => set('page', String(page - 1))}>‹ Trước</button><button className="btn" disabled={page + 1 >= pages} onClick={() => set('page', String(page + 1))}>Sau ›</button></div></div>
        </>
      )}
    </div>
  );
}

export function Order({me, id}: {me: Me; id: string}) {
  const {data: o, error, reload, setData} = useLoad<OrderDetail>(`/orders/${encodeURIComponent(id)}`);
  const act = useAction();
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const back = <a className="back" href="#orders">‹ Danh sách đơn</a>;
  if (!o) return <>{back}<Loading error={error} reload={reload} /></>;
  const post = (path: string, body: unknown, done: string) => act.run(async () => {
    setMsg('');
    setData(await api<OrderDetail>(`/orders/${o.id}/${path}`, body));
    setMsg(done);
  });
  return (
    <>
      <div className="row" style={{justifyContent: 'space-between'}}>
        {back}
        {o.can.resend && <button className="btn" disabled={act.busy} onClick={() => post('resend', {}, 'Đã xếp gửi lại email giao. Kết quả ở mục Email giao bài.')}>Gửi lại email giao</button>}
      </div>
      <Err text={act.error} />
      {msg && <div className="okmsg" role="status">{msg}</div>}
      <div className="card">
        <h2><span className="mono" style={{fontSize: 16}}>{o.id}</span> <B b={o.deliver} /></h2>
        <div className="states">{o.states.map(s => <div className="state" key={s.label}>{s.label}<b style={s.tone === 'none' ? undefined : {color: `var(--${s.tone})`}}>{s.value}</b></div>)}</div>
        <div className="note">Bốn trạng thái độc lập. Khoản thu chỉ đổi khi VNPAY xác nhận.</div>
      </div>
      <div className="detail">
        <div className="col">
          {me.role !== 'TC' && (
            <Card title="Phiên bản và quyền" src="Mỗi hàng là một phiên bản. Nguồn: orders.takes, acoustic, entitlements.">
              {!o.versions.length ? <Empty>Chưa có bản nào.</Empty> : (
                <div className="tw"><table className="tbl files">
                  <thead><tr><th>Phiên bản</th><th>Bài đầy đủ</th><th>Tải chất lượng cao</th><th>Karaoke</th></tr></thead>
                  <tbody>{o.versions.map(v => <tr key={v.name}><td>{v.name} {v.sent && <span className="b info">đang gửi đi</span>}</td>{v.cells.map((c, i) => <td key={i}><B b={c} /></td>)}</tr>)}</tbody>
                </table></div>
              )}
              <div className="note">Lượt tạo lại: đã dùng {o.regensUsed}/{o.regensMax}. Khách chưa dùng lượt không phải giao thiếu.</div>
            </Card>
          )}
          <Card title="Dòng thời gian" src="Hệ thống · đối tác · nhân viên. Giờ Việt Nam.">
            <ul className="tl">{o.timeline.map((t, i) => <li key={i}><span className="tm">{when(t.at)}</span><span className={`dot ${t.kind}`} /><span>{t.text} <div className="who">{t.who}</div></span></li>)}</ul>
          </Card>
        </div>
        <div className="col">
          <Card title="Tổng quan"><div style={{marginTop: 8}}><KV rows={o.facts} /></div></Card>
          {o.can.assign && (
            <Card title="Phân công">
              <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 8}}>
                <select aria-label="Nhân viên vận hành" value={who} onChange={e => setWho(e.target.value)}><option value="">Chọn nhân viên vận hành</option>{o.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                <input aria-label="Ghi chú" placeholder="Việc cần làm (không ghi thông tin khách)" maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
              </div>
              <div className="row" style={{marginTop: 10}}><button className="btn pri" disabled={!who || act.busy} onClick={() => post('assign', {staffId: who, note}, 'Đã phân công.')}>Giao việc</button>{!o.staff.length && <span className="note" style={{margin: 0}}>Chưa có nhân viên vận hành nào đang hoạt động.</span>}</div>
            </Card>
          )}
          <Card title="Thanh toán">
            {!o.payments.length ? <Empty>Chưa có giao dịch.</Empty> : (
              <div className="tw"><table className="tbl">
                <thead><tr><th>Mã GD</th><th>Lúc</th><th className="num">Số tiền</th><th>Trạng thái</th></tr></thead>
                <tbody>{o.payments.map(p => <tr key={p.ref}><td className="mono">{can(me, 'F02') ? <a className="link mono" href={`#pay?q=${p.ref}`}>{p.ref}</a> : p.ref}</td><td>{when(p.createdAt)}</td><td className="num">{vnd(p.amount)}</td><td><B b={p.status} /></td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
          <Card title="Hỗ trợ liên quan">
            {!o.claims.length ? <Empty>Không có khiếu nại.</Empty> : <div className="tasks">{o.claims.map(k => <div className="task" key={k.id}><span className="b warn">KN</span><span><a className="link mono" href={`#claims/${k.id}`}>{k.id}</a><div className="s">{k.issue}</div></span><B b={k.status} /><span /></div>)}</div>}
            <div className="note">Mở được liên kết không có nghĩa là xem được nội dung bên kia.</div>
          </Card>
        </div>
      </div>
    </>
  );
}
