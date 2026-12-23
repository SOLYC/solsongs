import {useState} from 'react';
import {CLAIM_CLOSE, type ClaimDetail, type ClaimRow, type Me} from '../../shared/admin';
import {ago, api, B, Card, Empty, Err, go, KV, Loading, useAction, useLoad, when} from './ui';

const HOUR = 3600_000;
function Reply({r}: {r: ClaimRow}) {
  if (r.firstReplyAt) return <span className="due">đã trả lời {when(r.firstReplyAt)}</span>;
  if (r.closed) return <>—</>;
  const age = Date.now() - r.createdAt;
  return <span className={`due ${age > 72 * HOUR ? 'late' : age > 12 * HOUR ? 'soon' : ''}`}>chờ {ago(r.createdAt)}</span>;
}

export function Claims({me, query}: {me: Me; query: URLSearchParams}) {
  const own = me.role === 'CS' || me.role === 'RT';
  const f = query.get('f') ?? (own ? 'mine' : 'open');
  const {data, error, reload} = useLoad<{rows: ClaimRow[]; counts: Record<string, number>}>(`/claims?f=${f}`);
  if (!data) return <Loading error={error} reload={reload} />;
  const tabs = (own ? [['mine', 'Của tôi'], ['new', 'Chưa nhận'], ['waiting', 'Chờ bộ phận khác'], ['closed', 'Đã đóng']] : me.role === 'TC' ? [['open', 'Chờ Tài chính']] : [...(me.role === 'AD' ? [['mine', 'Của tôi']] : []), ['open', 'Đang mở'], ['new', 'Chưa nhận'], ['waiting', 'Chờ bộ phận khác'], ['closed', 'Đã đóng']]) as [string, string][];
  return (
    <div className="card">
      <div className="filters"><div className="seg">{tabs.map(([v, l]) => <button key={v} className={v === f ? 'on' : ''} aria-pressed={v === f} onClick={() => go(`claims?f=${v}`)}>{l} ({data.counts[v]})</button>)}</div></div>
      {!data.rows.length ? <Empty>Không có vụ việc nào ở mục này.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Mã</th><th>Nhận lúc</th><th>Loại · vấn đề</th><th>Đơn</th><th>Phụ trách</th><th>Trạng thái</th><th>Phản hồi đầu</th></tr></thead>
          <tbody>{data.rows.map(r => (
            <tr key={r.id} className="click" onClick={() => go(`claims/${r.id}`)}><td><a className="link mono" href={`#claims/${r.id}`} onClick={e => e.stopPropagation()}>{r.id}</a></td><td>{when(r.createdAt)}</td><td>{r.kind} · {r.issue}</td><td className="mono">{r.orderId ?? '—'}</td><td>{r.assignee ?? '—'}</td><td><B b={r.status} /></td><td><Reply r={r} /></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="note">Cam kết phản hồi trong 12 giờ làm việc. Lịch giờ làm việc chưa chốt nên cột này hiện giờ thật đã trôi qua.</div>
    </div>
  );
}

const TYPE: Record<string, string> = {take: 'Nhận vụ việc', assign: 'Giao cho', note: 'Ghi chú nội bộ', reply: 'Trả lời khách', transfer: 'Chuyển', result: 'Kết quả tra soát', close: 'Đóng', reopen: 'Mở lại'};

export function Claim({me, id}: {me: Me; id: string}) {
  const {data: k, error, reload, setData} = useLoad<ClaimDetail>(`/claims/${encodeURIComponent(id)}`);
  const act = useAction();
  const [type, setType] = useState('note');
  const [text, setText] = useState('');
  const [to, setTo] = useState('TC');
  const [result, setResult] = useState('');
  const [who, setWho] = useState('');
  const back = <a className="back" href="#claims">‹ Danh sách khiếu nại</a>;
  if (!k) return <>{back}<Loading error={error} reload={reload} /></>;
  const post = (path: string, body: unknown) => act.run(async () => {
    const r = await api<ClaimDetail | {done: true}>(`/claims/${k.id}/${path}`, body);
    setText('');
    if ('done' in r) go('claims');
    else setData(r);
  });
  const work = k.can.work && !k.closed;
  const targets = ([['TC', 'Tài chính tra soát'], ['QV', 'Vận hành xử lý'], ...(k.team === 'CS' ? [['RT', 'Quyền riêng tư và nội dung']] : [['CS', 'Chăm sóc khách hàng']])]) as [string, string][];
  return (
    <>
      {back}
      <Err text={act.error} />
      <div className="card">
        <h2><span className="mono">{k.id}</span> · {k.issue} <B b={k.status} /></h2>
        <div className="detail even" style={{marginTop: 8}}>
          <div>
            <KV rows={[
              ['Khách', <span className="masked">{k.customer}{k.accountMatch ? ' · khớp email tài khoản' : ' · không gắn tài khoản'}</span>],
              ['Đơn liên quan', k.orderId ? (me.role === 'RT' ? <span className="mono">{k.orderId}</span> : <a className="link mono" href={`#orders/${k.orderId}`}>{k.orderId}</a>) : k.orderRef ? `Khách ghi: ${k.orderRef}` : '—'],
              ['Email báo nhận', <>khách: <B b={k.mails.ack} /> · hộp hỗ trợ: <B b={k.mails.notify} /></>],
              ['Mốc', <>Nhận {when(k.createdAt)} · phản hồi đầu: {k.firstReplyAt ? when(k.firstReplyAt) : 'chưa'}</>],
              ['Phụ trách', k.assignee ?? 'Chưa ai nhận'],
              ...(k.work ? [['Tác phẩm', k.work] as [string, string]] : []),
              ...(k.role ? [['Tư cách', k.role] as [string, string]] : []),
              ...(k.links ? [['Liên kết khách gửi', <span className="pre">{k.links}</span>] as [string, React.ReactNode]] : []),
            ]} />
            {k.description !== null ? <><h2 style={{marginTop: 14}}>Khách mô tả</h2><div className="pre">{k.description}</div></> : <div className="note">Mô tả của khách và ảnh đính kèm chỉ mở cho người phụ trách vụ việc.</div>}
            {!!k.files.length && <div className="thumbs">{k.files.map(f => <a key={f.url} className="btn" href={f.url} target="_blank" rel="noreferrer">{f.name}</a>)}</div>}
            {k.description !== null && <div className="note">Mỗi lần mở vụ việc và ảnh đều ghi nhật ký.</div>}
          </div>
          <div style={{display: 'flex', flexDirection: 'column', gap: 10}}>
            {k.can.take && <div className="row"><button className="btn pri" disabled={act.busy} onClick={() => post('take', {})}>Nhận vụ việc</button></div>}
            {k.can.assign && (
              <div className="row">
                <select aria-label="Giao cho" className="btn" value={who} onChange={e => setWho(e.target.value)}><option value="">Giao cho…</option>{k.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                <button className="btn" disabled={!who || act.busy} onClick={() => post('assign', {staffId: who})}>Phân công</button>
              </div>
            )}
            {k.can.result && !k.can.work && (
              <>
                <div className="form" style={{gridTemplateColumns: '1fr'}}><textarea aria-label="Kết quả tra soát" placeholder="Kết quả tra soát để người phụ trách trả lời khách" value={text} onChange={e => setText(e.target.value)} /></div>
                <div className="row"><button className="btn pri" disabled={act.busy} onClick={() => post('act', {type: 'result', text})}>Trả kết quả</button></div>
              </>
            )}
            {work && (
              <>
                <div className="form" style={{gridTemplateColumns: '1fr'}}>
                  <select aria-label="Việc cần làm" value={type} onChange={e => setType(e.target.value)}><option value="note">Ghi chú nội bộ</option><option value="reply">Trả lời khách (gửi email)</option><option value="transfer">Chuyển bộ phận</option><option value="close">Đóng vụ việc</option></select>
                  {type === 'transfer' && <select aria-label="Bộ phận nhận" value={to} onChange={e => setTo(e.target.value)}>{targets.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
                  {type === 'close' && <select aria-label="Kết quả" value={result} onChange={e => setResult(e.target.value)}><option value="">Chọn kết quả</option>{CLAIM_CLOSE.map(x => <option key={x}>{x}</option>)}</select>}
                  <textarea aria-label="Nội dung" placeholder={type === 'reply' ? 'Nội dung gửi cho khách. Lời chào, mã khiếu nại và chữ ký được thêm tự động.' : type === 'transfer' ? 'Việc cần làm (không chép thư của khách)' : type === 'close' ? 'Ghi thêm (không bắt buộc)' : 'Nội dung…'} value={text} onChange={e => setText(e.target.value)} style={{minHeight: type === 'reply' ? 140 : 60}} />
                </div>
                <div className="row"><button className="btn pri" disabled={act.busy} onClick={() => post('act', {type, text, to, result})}>{act.busy ? 'Đang gửi…' : ({note: 'Lưu ghi chú', reply: 'Gửi email cho khách', transfer: 'Chuyển', close: 'Đóng vụ việc'} as Record<string, string>)[type]}</button></div>
              </>
            )}
            {k.can.work && k.closed && <div className="row"><button className="btn" disabled={act.busy} onClick={() => post('act', {type: 'reopen'})}>Mở lại vụ việc</button></div>}
          </div>
        </div>
      </div>
      <Card title="Diễn biến">
        {!k.events.length ? <Empty>Chưa có thao tác nào.</Empty> : <ul className="tl">{k.events.map((e, i) => <li key={i}><span className="tm">{when(e.at)}</span><span className="dot staff" /><span><b>{TYPE[e.type] ?? e.type}</b> {e.mail && <B b={e.mail} />}{e.body && <div className="pre">{e.body}</div>}<div className="who">{e.who}</div></span></li>)}</ul>}
      </Card>
    </>
  );
}
