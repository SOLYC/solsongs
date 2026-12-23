import {useState} from 'react';
import {type Me, type PayFilter, type PaymentRow, type PayView, REFUND_LABEL, type RefundView} from '../../shared/admin';
import {api, B, Card, Empty, Err, fromLocal, go, KV, Loading, toLocal, reveal, useAction, useLoad, vnd, when} from './ui';

const STEPS = ['Đề nghị', 'Duyệt', 'Gửi lệnh VNPAY', 'Xác nhận đã hoàn'];
const AT: Record<RefundView['status'], number> = {pending: 1, returned: 0, rejected: 1, approved: 2, sending: 2, sent: 3, unknown: 3, done: 4, failed: 3};

function RefundForm({start, onSave, onCancel}: {start: {title: string; amount: number; max: number; reason: string; customerAt: number | null; basisAt: number | null}; onSave: (b: unknown) => Promise<void>; onCancel: () => void}) {
  const [f, setF] = useState({amount: String(start.amount), reason: start.reason, customerAt: toLocal(start.customerAt), basisAt: toLocal(start.basisAt)});
  const act = useAction();
  return (
    <div ref={reveal}>
    <Card title={start.title} src={`Hoàn tối đa ${vnd(start.max)}. Đủ số tiền là hoàn toàn phần, ít hơn là hoàn một phần.`}>
      <div className="form">
        <label htmlFor="r-a">Số tiền hoàn (₫)</label><input id="r-a" inputMode="numeric" value={f.amount} onChange={e => setF({...f, amount: e.target.value.replace(/\D/g, '')})} />
        <label htmlFor="r-c">Khách yêu cầu lúc</label><input id="r-c" type="datetime-local" value={f.customerAt} onChange={e => setF({...f, customerAt: e.target.value})} />
        <label htmlFor="r-b">Nhận sản phẩm hoặc phát sinh lỗi lúc</label><input id="r-b" type="datetime-local" value={f.basisAt} onChange={e => setF({...f, basisAt: e.target.value})} />
        <label htmlFor="r-r">Căn cứ</label><textarea id="r-r" maxLength={1000} value={f.reason} onChange={e => setF({...f, reason: e.target.value})} placeholder="Vì sao hoàn, đối chiếu với gì (không ghi thông tin cá nhân của khách)" />
      </div>
      <div className="note">Giờ Việt Nam. Hai mốc dùng để kiểm điều kiện 6 giờ của chính sách hoàn tiền; bỏ trống thì đề nghị bị đánh dấu cần rà soát.</div>
      <Err text={act.error} />
      <div className="row" style={{marginTop: 10}}>
        <button className="btn pri" disabled={act.busy} onClick={() => act.run(() => onSave({amount: Number(f.amount), reason: f.reason, customerAt: fromLocal(f.customerAt), basisAt: fromLocal(f.basisAt)}))}>Gửi duyệt</button>
        <button className="btn" onClick={onCancel}>Huỷ</button>
      </div>
    </Card>
    </div>
  );
}

function Refund({r, onChange}: {r: RefundView; onChange: () => void}) {
  const act = useAction();
  const [text, setText] = useState('');
  const [edit, setEdit] = useState(false);
  const [sure, setSure] = useState(false);
  const post = (path: string, body: object, method?: string) => act.run(async () => {
    await api(`/refunds/${r.id}${path}`, {version: r.version, ...body}, method);
    setText('');
    setSure(false);
    onChange();
  });
  if (edit) {
    return <RefundForm start={{title: `Sửa đề nghị ${r.id}`, amount: r.amount, max: r.paid - r.refunded, reason: r.reason, customerAt: r.customerAt, basisAt: r.basisAt}} onCancel={() => setEdit(false)}
      onSave={async b => { await api(`/refunds/${r.id}`, {...(b as object), version: r.version}, 'PUT'); setEdit(false); onChange(); }} />;
  }
  const at = AT[r.status];
  const late = r.dueAt && r.dueAt < Date.now();
  return (
    <div className="card">
      <h2>Đề nghị hoàn tiền <span className="mono" style={{fontWeight: 500}}>{r.id}</span> <B b={REFUND_LABEL[r.status]} /></h2>
      <div className="steps">{STEPS.map((s, i) => <div key={s} className={i < at ? 'done' : i === at ? 'cur' : ''}>{s}</div>)}</div>
      <div className="detail even">
        <KV rows={[
          ['Giao dịch gốc', <><span className="mono">{r.ref}</span> · {vnd(r.paid)}</>],
          ['Đơn', <a className="link mono" href={`#orders/${r.orderId}`}>{r.orderId}</a>],
          ['Đề nghị hoàn', <><b>{vnd(r.amount)}</b> · {r.amount === r.paid ? 'toàn phần' : 'một phần'}{r.refunded ? ` · trước đó đã hoàn ${vnd(r.refunded)}` : ''}</>],
          ['Căn cứ', <span className="pre">{r.reason}</span>],
          ['Khách yêu cầu lúc', <>{when(r.customerAt)} <B b={r.window} /></>],
          ['Người lập', `${r.createdBy} · ${when(r.createdAt)}`],
          ...(r.decidedBy ? [['Người quyết định', `${r.decidedBy} · ${when(r.decidedAt)}${r.decideReason ? ` · ${r.decideReason}` : ''}`] as [string, string]] : []),
          ...(r.dueAt ? [['Hạn hoàn', <span className={`due ${late ? 'late' : ''}`}>{when(r.dueAt)}{late ? ' · đã quá 72 giờ' : ''}</span>] as [string, React.ReactNode]] : []),
          ...(r.sentBy ? [['Gửi lệnh', `${r.sentBy} · ${when(r.sentAt)}${r.providerCode ? ` · mã VNPAY ${r.providerCode}` : ''}`] as [string, string]] : []),
          ...(r.evidence ? [['Bằng chứng', `${r.evidence} · ${when(r.closedAt)}`] as [string, string]] : []),
        ]} />
        <div style={{display: 'flex', flexDirection: 'column', gap: 10}}>
          {r.can.decide && (
            <>
              <div className="form" style={{gridTemplateColumns: '1fr'}}><textarea aria-label="Lý do" placeholder="Lý do (bắt buộc khi trả lại hoặc từ chối)" value={text} onChange={e => setText(e.target.value)} /></div>
              <div className="row">
                <button className="btn ok" disabled={act.busy} onClick={() => post('/decide', {decision: 'approve', reason: text})}>Duyệt {vnd(r.amount)}</button>
                <button className="btn" disabled={act.busy} onClick={() => post('/decide', {decision: 'return', reason: text})}>Trả lại bổ sung</button>
                <button className="btn bad" disabled={act.busy} onClick={() => post('/decide', {decision: 'reject', reason: text})}>Từ chối</button>
              </div>
            </>
          )}
          {r.can.send && (
            <>
              <div className="callout warn">Lệnh gửi sang VNPAY đúng một lần và không rút lại được. Nếu cổng không trả lời rõ, đề nghị chuyển sang đối soát chứ không gửi lại.</div>
              <label className="row"><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> Hoàn {vnd(r.amount)} cho giao dịch {r.ref}</label>
              <div className="row"><button className="btn pri" disabled={!sure || act.busy} onClick={() => post('/send', {})}>{act.busy ? 'Đang gửi…' : 'Gửi lệnh hoàn'}</button></div>
            </>
          )}
          {r.can.confirm && (
            <>
              <div className="callout">“Đã gửi lệnh” chưa phải “đã hoàn”. Chỉ xác nhận khi có mã tham chiếu, sao kê hoặc kết quả tra soát.</div>
              <div className="form" style={{gridTemplateColumns: '1fr'}}><textarea aria-label="Bằng chứng" placeholder="Bằng chứng" value={text} onChange={e => setText(e.target.value)} /></div>
              <div className="row"><button className="btn ok" disabled={act.busy} onClick={() => post('/confirm', {outcome: 'done', evidence: text})}>Xác nhận đã hoàn</button><button className="btn bad" disabled={act.busy} onClick={() => post('/confirm', {outcome: 'failed', evidence: text})}>Hoàn không thành công</button></div>
            </>
          )}
          {r.can.edit && <div className="row"><button className="btn" onClick={() => setEdit(true)}>Sửa đề nghị</button><span className="note" style={{margin: 0}}>Sửa xong phải duyệt lại.</span></div>}
          {r.can.why && <div className="callout">{r.can.why}</div>}
          <Err text={act.error} />
        </div>
      </div>
    </div>
  );
}

export function Pay({query, days, focus}: {me: Me; query: URLSearchParams; days: string; focus?: string}) {
  const f = (query.get('f') ?? 'check') as PayFilter;
  const q = query.get('q') ?? '';
  const {data, error, reload} = useLoad<PayView>(`/pay?f=${f}&days=${days}&q=${encodeURIComponent(q)}`);
  const act = useAction();
  const [form, setForm] = useState<PaymentRow | null>(null);
  const [said, setSaid] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} reload={reload} />;
  const k = data.kpis;
  const delta = k.prevGross ? Math.round(((k.gross - k.prevGross) / k.prevGross) * 100) : null;
  const shown = data.refunds.find(r => r.id === (open ?? focus)) ?? (open || focus ? undefined : data.refunds.find(r => !['done', 'failed', 'rejected'].includes(r.status)));
  const query1 = (ref: string) => act.run(async () => {
    const r = await api<{text: string}>(`/pay/${encodeURIComponent(ref)}/query`, {});
    setSaid(s => ({...s, [ref]: r.text}));
    await reload();
  });
  return (
    <>
      <Err text={error || act.error} />
      <div className="grid" style={{gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))'}}>
        <div className="card kpi"><div className="l">Thu thành công</div><div className="v">{vnd(k.gross)}</div><div className={`d ${delta === null ? '' : delta >= 0 ? 'up' : 'down'}`}>{delta === null ? 'kỳ trước chưa có thu' : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}% so kỳ trước`}</div></div>
        <div className="card kpi"><div className="l">Hoàn đã xác nhận</div><div className="v">{vnd(k.refunded)}</div><div className="d">{k.refundCount} khoản</div></div>
        <div className="card kpi"><div className="l">Thu sau hoàn</div><div className="v">{vnd(k.net)}</div><div className="d">không phải lợi nhuận</div></div>
        <div className="card kpi"><div className="l">Đơn trả tiền</div><div className="v">{k.orders}</div></div>
      </div>
      <Card title="Giao dịch VNPAY" code="TC2" src="Nguồn: payment_attempts, payment_items, entitlements. Không có dữ liệu thẻ.">
        <div className="filters">
          {q ? <span>Kết quả cho <span className="mono">{q}</span> <button className="link" onClick={() => go('pay')}>Bỏ tìm</button></span>
            : <div className="seg">{([['check', 'Cần xem'], ['paid', 'Đã thu'], ['pending', 'Chờ'], ['failed', 'Không thành']] as [PayFilter, string][]).map(([v, l]) => <button key={v} className={v === f ? 'on' : ''} aria-pressed={v === f} onClick={() => go(`pay?f=${v}`)}>{l} ({data.counts[v]})</button>)}</div>}
        </div>
        {!data.rows.length ? <Empty>Không có giao dịch nào ở mục này.</Empty> : (
          <div className="tw"><table className="tbl">
            <thead><tr><th>Mã GD</th><th>Đơn</th><th>Lúc</th><th className="num">Số tiền</th><th>Cổng</th><th>Gói</th><th>Vấn đề</th><th /></tr></thead>
            <tbody>
              {data.rows.map(p => (
                <tr key={p.ref}>
                  <td className="mono">{p.ref}</td><td><a className="link mono" href={`#orders/${p.orderId}`}>{p.orderId}</a></td><td>{when(p.paidAt ?? p.createdAt)}</td><td className="num">{vnd(p.amount)}</td><td><B b={p.status} /></td>
                  <td>{p.items.join(', ')}{!!p.missing.length && <> <span className="b bad">thiếu {p.missing.join(', ')}</span></>}</td>
                  <td>{p.issue ?? '—'}{said[p.ref] && <div className="note" role="status">{said[p.ref]}</div>}</td>
                  <td><div className="row" style={{flexWrap: 'nowrap'}}><button className="btn" disabled={act.busy} onClick={() => query1(p.ref)}>Tra soát</button>{p.refundable > 0 && <button className="btn" onClick={() => setForm(p)}>Lập đề nghị hoàn</button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {data.rows.length === 50 && <div className="note">Chỉ hiện 50 giao dịch mới nhất. Tìm theo mã để xem giao dịch cũ hơn.</div>}
      </Card>
      {form && <RefundForm key={form.ref} start={{title: `Lập đề nghị hoàn · ${form.ref}`, amount: form.refundable, max: form.refundable, reason: '', customerAt: null, basisAt: null}} onCancel={() => setForm(null)}
        onSave={async b => { const r = await api<RefundView>('/refunds', {ref: form.ref, ...(b as object)}); setForm(null); setOpen(r.id); await reload(); }} />}
      <Card title="Đề nghị hoàn tiền" code="TC4">
        {!data.refunds.length ? <Empty>Chưa có đề nghị nào.</Empty> : (
          <div className="tw"><table className="tbl">
            <thead><tr><th>Mã</th><th>Giao dịch</th><th className="num">Số tiền</th><th>Người lập</th><th>Trạng thái</th><th>Hạn hoàn</th></tr></thead>
            <tbody>{data.refunds.map(r => <tr key={r.id} className={`click ${r.id === shown?.id ? 'sel' : ''}`} onClick={() => setOpen(r.id)}><td><button className="link mono">{r.id}</button></td><td className="mono">{r.ref}</td><td className="num">{vnd(r.amount)}</td><td>{r.createdBy}</td><td><B b={REFUND_LABEL[r.status]} /></td><td>{when(r.dueAt)}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
      {shown && <Refund key={`${shown.id}:${shown.version}:${shown.status}`} r={shown} onChange={reload} />}
    </>
  );
}
