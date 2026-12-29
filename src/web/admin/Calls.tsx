import {useEffect, useState} from 'react';
import type {BudgetView, CallsView} from '../../shared/admin';
import {api, Card, day, Empty, Err, Loading, useAction, useLoad} from './ui';
import {pct, usd} from './Reports';

const SPAN: Record<string, string> = {1: 'hôm nay', 7: 'trong 7 ngày', 30: 'trong 30 ngày'};
const n1 = (x: number) => x.toLocaleString('vi-VN', {maximumFractionDigits: 1});
const took = (ms: number | null) => (ms === null ? '—' : ms < 60_000 ? `${n1(ms / 1000)} giây` : `${n1(ms / 60_000)} phút`);
export function Calls({days}: {days: string}) {
  const {data, error, reload} = useLoad<CallsView>(`/calls?days=${days}`);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <Card title={`Lượt gọi ${SPAN[days]}`}>
      {!data.rows.length ? <Empty>Chưa có lượt gọi nào {SPAN[days]}.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Dịch vụ</th><th className="num">Lượt gọi</th><th className="num">Lỗi</th><th className="num">Trả lời, giữa</th><th className="num">Token</th><th className="num">Chi phí</th></tr></thead>
          <tbody>{data.rows.map(r => <tr key={r.name}><td>{r.name}{!!r.errors.length && <div className="note" style={{margin: 0}}>{r.errors.join(', ')}</div>}</td><td className="num">{r.calls.toLocaleString('vi-VN')}</td><td className="num">{pct(r.fails, r.calls)}</td><td className="num">{took(r.midMs)}</td><td className="num">{r.tokens ? r.tokens.toLocaleString('vi-VN') : '—'}</td><td className="num">{usd(r.usd)}</td></tr>)}</tbody>
        </table></div>
      )}
      <div className="note">{data.since ? `Bắt đầu ghi từ ${day(data.since)}, không có số cũ. ` : 'Bắt đầu ghi từ ngày lên bản này, không có số cũ. '}Mỗi lần app tự thử lại tính là một lượt. Tính cả lượt lỗi, không tính lượt bot tự kiểm tra, nên số lượt có thể khác tab Nhà cung cấp và key. Giữ 100 ngày.</div>
    </Card>
  );
}

export function Budget() {
  const {data: b, error, reload, setData} = useLoad<BudgetView>('/budget');
  const [f, setF] = useState({budget: '', walletLow: '', walletEmpty: ''});
  const [ok, setOk] = useState(false);
  const act = useAction();
  useEffect(() => { if (b) setF({budget: String(b.budget), walletLow: String(b.walletLow), walletEmpty: String(b.walletEmpty)}); }, [b]);
  if (!b) return <Loading error={error} reload={reload} />;
  const dirty = (['budget', 'walletLow', 'walletEmpty'] as const).some(k => f[k] !== String(b[k]));
  const row = (k: keyof typeof f, t: string, s: string) => (
    <div className="set"><div><div className="t">{t}</div><div className="s">{s}</div></div><div className="ctl">$<input type="number" min={0} aria-label={`${t}, đô la`} disabled={!b.canEdit} value={f[k]} onChange={e => { setOk(false); setF({...f, [k]: e.target.value}); }} /></div></div>
  );
  const part = b.budget ? b.spent / b.budget : 0;
  return (
    <Card title="Cảnh báo tiền">
      {row('budget', 'Ngân sách AI mỗi tháng', 'Báo khi dùng tới 80% và 100%. Đặt 0 là không báo')}
      {row('walletLow', 'Ví RunningHub cần để ý', 'Báo vàng khi số dư dưới mức này')}
      {row('walletEmpty', 'Ví RunningHub báo lỗi', 'Báo đỏ khi số dư dưới mức này')}
      {b.canEdit && <div className="row" style={{marginTop: 12}}><button className="btn pri" disabled={!dirty || act.busy} onClick={() => act.run(async () => { setData(await api<BudgetView>('/budget', {budget: f.budget === '' ? null : Number(f.budget), walletLow: f.walletLow === '' ? null : Number(f.walletLow), walletEmpty: f.walletEmpty === '' ? null : Number(f.walletEmpty)}, 'PUT')); setOk(true); })}>Lưu</button>{ok && <span className="okmsg" role="status">Đã lưu.</span>}</div>}
      <Err text={act.error} />
      <h3>Tháng này</h3>
      {!!b.budget && <div className="meter"><i style={{width: `${Math.min(100, part * 100)}%`, ...(part >= 0.8 ? {background: `var(--${part >= 1 ? 'bad' : 'warn'})`} : {})}} /></div>}
      <div className="note">Đã dùng {usd(b.spent)}{b.budget ? ` trên $${b.budget.toLocaleString('vi-VN')} (${pct(b.spent, b.budget)})` : ''}. Ví RunningHub {b.wallet === null ? 'chưa đọc được' : `còn ${usd(b.wallet)}`}. App chỉ báo, không tự dừng.{b.demo ? ' Bản thử: số lưu ở đây không gửi cho bot.' : ''}</div>
      {!!b.parts.length && (
        <div className="tw" style={{marginTop: 12}}><table className="tbl">
          <thead><tr><th>Khoản</th><th>Nhà cung cấp</th><th className="num">Tiền</th></tr></thead>
          <tbody>{b.parts.map(p => <tr key={p.label}><td>{p.label}</td><td>{p.provider}</td><td className="num">{usd(p.usd)}</td></tr>)}<tr><td><b>Tổng</b></td><td /><td className="num"><b>{usd(b.spent)}</b></td></tr></tbody>
        </table></div>
      )}
      {b.gap && <div className="note">Mục Nhà cung cấp và key bắt đầu ghi từ {b.gap.since.split('-').reverse().join('/')}, nên tháng này sẽ nhỏ hơn số ở đây {usd(b.gap.usd)}.</div>}
    </Card>
  );
}
