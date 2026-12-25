import {useRef, useState} from 'react';
import {type BillsView, type ReconList, type ReconView, USD_VND, VNPAY_FEE} from '../../shared/admin';
import {readVnpayFile} from '../../shared/vnpayFile';
import {api, B, Card, Empty, Err, Loading, useAction, useLoad, vnd, when} from './ui';
import {pct, usd} from './Reports';

/** 12 thang gan nhat, moi nhat truoc, khong truoc thang 1/2026. */
const MONTHS = (() => {
  const [y, m] = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7).split('-').map(Number);
  return Array.from({length: 12}, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7)).filter(x => x >= '2026-01');
})();
const label = (m: string) => `Tháng ${Number(m.slice(5))}/${m.slice(0, 4)}`;
const Month = ({value, onPick}: {value: string; onPick: (m: string) => void}) => <select className="btn" aria-label="Tháng" value={value} onChange={e => onPick(e.target.value)}>{MONTHS.map(m => <option key={m} value={m}>{label(m)}</option>)}</select>;
const SPAN: Record<string, string> = {1: 'Hôm nay', 7: '7 ngày', 30: '30 ngày'};

export function Bills({days}: {days: string}) {
  const [month, setMonth] = useState(MONTHS[0]);
  const {data: b, error, reload, setData} = useLoad<BillsView>(`/bills?month=${month}&days=${days}`);
  const [edit, setEdit] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const act = useAction();
  if (!b) return <Loading error={error} reload={reload} />;
  const total = b.ai.reduce((n, r) => n + r.usd, 0);
  const save = (item: string) => act.run(async () => {
    setData(await api<BillsView>(`/bills?days=${days}`, {month, item, amount: amount.trim() ? Number(amount) : null, note}, 'PUT'));
    setEdit(null);
  });
  return (
    <>
      <Card title="Chi phí AI, máy tự ghi">
        {!b.ai.length ? <Empty>Chưa tiêu gì trong kỳ.</Empty> : (
          <div className="tw"><table className="tbl">
            <thead><tr><th>Việc</th><th>Nhà cung cấp</th><th className="num">{SPAN[days]}</th><th className="num">Tỷ trọng</th></tr></thead>
            <tbody>{b.ai.map(r => <tr key={r.label}><td>{r.label}</td><td>{r.provider}</td><td className="num">{usd(r.usd)}</td><td className="num">{pct(r.usd, total)}</td></tr>)}<tr><td><b>Tổng</b></td><td /><td className="num"><b>{usd(total)}</b></td><td /></tr></tbody>
          </table></div>
        )}
      </Card>
      <Card title="Chi phí khác, nhập tay mỗi tháng">
        <div className="row" style={{marginTop: 8}}><Month value={month} onPick={m => { setEdit(null); setMonth(m); }} /></div>
        <div className="tw"><table className="tbl">
          <thead><tr><th>Khoản</th><th>Nhóm</th><th className="num">Số tiền</th><th>Ghi chú</th><th /></tr></thead>
          <tbody>
            {b.items.map(i => (
              <tr key={i.key}>
                <td>{i.label}</td><td>{i.group}</td><td className="num">{i.amount === null ? '—' : i.unit === 'usd' ? usd(i.amount) : vnd(i.amount)}</td>
                <td>{i.note}{i.by && <div className="note" style={{margin: 0}}>{i.by}, {when(i.at)}</div>}</td>
                <td>{b.canEdit && <button className="btn" disabled={act.busy} onClick={() => { setEdit(i.key); setAmount(i.amount === null ? '' : String(i.amount)); setNote(i.note ?? ''); }}>{i.amount === null ? 'Nhập' : 'Sửa'}</button>}</td>
              </tr>
            ))}
            <tr><td>Phí cổng VNPAY</td><td>Phí cổng</td><td className="num">{vnd(b.fee)}</td><td>{(VNPAY_FEE * 100).toLocaleString('vi-VN')}% của {vnd(b.gross)}, ước tính</td><td><B b={{tone: 'none', text: 'tự tính'}} /></td></tr>
          </tbody>
        </table></div>
        {b.items.filter(i => i.key === edit).map(i => (
          <form key={i.key} onSubmit={e => { e.preventDefault(); void save(i.key); }}>
            <h3>{i.label}, {label(month).toLowerCase()}</h3>
            <div className="form">
              <input type="number" min={0} step={i.unit === 'usd' ? '0.01' : '1000'} autoFocus aria-label={`Số tiền, ${i.unit === 'usd' ? 'USD' : 'đồng'}`} placeholder={`Số tiền (${i.unit === 'usd' ? 'USD' : 'đồng'})`} value={amount} onChange={e => setAmount(e.target.value)} />
              <input aria-label="Ghi chú" placeholder="Số hoá đơn hoặc ghi chú" maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
            </div>
            <div className="row" style={{marginTop: 10}}><button className="btn pri" disabled={act.busy}>Lưu</button><button type="button" className="btn" onClick={() => setEdit(null)}>Bỏ</button><span className="note" style={{margin: 0}}>Để trống số tiền là xoá số đã nhập.</span></div>
          </form>
        ))}
        <Err text={act.error} />
        <div className="note">Số nhập ở đây chia đều theo ngày để tính lợi nhuận ở mục Kết quả. Quy đổi 1 USD = {USD_VND.toLocaleString('vi-VN')}đ.</div>
      </Card>
    </>
  );
}

const List = ({title, l}: {title: string; l: ReconList}) => (!l.rows.length ? null : (
  <>
    <h3>{title}</h3>
    <div className="tw"><table className="tbl"><thead><tr><th>Mã giao dịch</th><th className="num">Số tiền</th><th>Ghi chú</th></tr></thead>
      <tbody>{l.rows.map(r => <tr key={r.ref}><td><a className="link mono" href={`#pay?q=${encodeURIComponent(r.ref)}`}>{r.ref}</a></td><td className="num">{vnd(r.vnd)}</td><td>{r.note}</td></tr>)}</tbody></table></div>
    {l.n > l.rows.length && <div className="note">Hiện {l.rows.length} trên {l.n} giao dịch.</div>}
  </>
));
export function Recon() {
  const [month, setMonth] = useState(MONTHS[0]);
  const {data: v, error, reload, setData} = useLoad<ReconView>(`/recon?month=${month}`);
  const [skipped, setSkipped] = useState(0);
  const act = useAction();
  const file = useRef<HTMLInputElement>(null);
  if (!v) return <Loading error={error} reload={reload} />;
  const pick = (f: File | undefined) => f && act.run(async () => {
    const r = readVnpayFile(await f.text());
    if (!r.rows.length) throw new Error('Tệp không có giao dịch thành công nào.');
    setData(await api<ReconView>('/recon', {month, rows: r.rows}));
    setSkipped(r.skipped);
  });
  const r = v.run;
  return (
    <Card title="Đối soát với VNPAY">
      <div className="row" style={{marginTop: 8}}>
        <Month value={month} onPick={m => { setSkipped(0); setMonth(m); }} />
        {v.canRun && <button className="btn pri" disabled={act.busy} onClick={() => file.current?.click()}>{act.busy ? 'Đang đối soát…' : 'Tải tệp VNPAY lên'}</button>}
        {v.canReport && <a className="btn" href={`/api/admin/bills/report?month=${month}`} download>Xuất báo cáo tháng</a>}
        <input ref={file} type="file" accept=".csv,.txt,text/csv" hidden aria-label="Tệp VNPAY" onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      <Err text={act.error} />
      {!r ? <Empty>{label(month)} chưa đối soát. Tải tệp giao dịch dạng CSV từ trang quản lý của VNPAY rồi đưa lên đây.</Empty> : (
        <>
          <div className="tw"><table className="tbl">
            <thead><tr><th>Kết quả</th><th className="num">Giao dịch</th><th className="num">Số tiền</th></tr></thead>
            <tbody>{([['Khớp', 'ok', r.match], ['Có ở VNPAY, thiếu ở Solsong', 'bad', r.noUs], ['Có ở Solsong, thiếu ở VNPAY', 'warn', r.noVnp], ['Hai bên lệch số tiền', 'bad', r.diff]] as const).map(([t, tone, l]) => <tr key={t}><td><B b={{tone: l.n || tone === 'ok' ? tone : 'none', text: t}} /></td><td className="num">{l.n}</td><td className="num">{vnd(l.vnd)}</td></tr>)}</tbody>
          </table></div>
          <List title="Có ở VNPAY, thiếu ở Solsong" l={r.noUs} /><List title="Có ở Solsong, thiếu ở VNPAY" l={r.noVnp} /><List title="Lệch số tiền" l={r.diff} />
          <div className="note">{r.by} đối soát lúc {when(r.at)}.{r.sim ? ` Bỏ qua ${r.sim} giao dịch giả lập của bản thử.` : ''}{r.dup ? ` Tệp có ${r.dup} mã lặp lại.` : ''}{skipped ? ` Bỏ qua ${skipped} dòng không thành công hoặc không đọc được.` : ''}</div>
        </>
      )}
      <div className="note">Tệp được đọc ngay trên máy này; chỉ mã giao dịch và số tiền được gửi lên.</div>
    </Card>
  );
}
