import type {AiView, KeySpend} from '../../shared/admin';
import {B, Card, Empty, Loading, useLoad} from './ui';
import {usd} from './Reports';

const dmy = (d: string) => d.split('-').reverse().join('/');
const SPAN: Record<string, string> = {1: 'hôm nay', 7: '7 ngày qua', 30: '30 ngày qua'};

function Key({k, span}: {k: KeySpend; span: string}) {
  return (
    <Card title={<>{k.provider} <B b={k.current ? {tone: 'ok', text: k.name} : {tone: 'none', text: k.name}} /></>} src={k.from ? `Ghi từ ${dmy(k.from)}${k.current || !k.to ? '' : `, lượt cuối ${dmy(k.to)}`}.` : 'Chưa có lượt gọi nào từ khi bắt đầu ghi.'}>
      <div className="kpis"><div className="kpi"><div className="v">{usd(k.period)}</div><div className="l">{span}, {k.calls.toLocaleString('vi-VN')} lượt</div></div><div className="kpi"><div className="v">{usd(k.total)}</div><div className="l">từ khi bắt đầu ghi</div></div></div>
      {!k.lines.length ? <Empty>Chưa tiêu gì trong {span}.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Việc</th><th className="num">Lượt</th><th className="num">Token</th><th className="num">Tiền</th></tr></thead>
          <tbody>{k.lines.map(l => <tr key={l.label}><td>{l.label}</td><td className="num">{l.calls.toLocaleString('vi-VN')}</td><td className="num">{l.tokens ? l.tokens.toLocaleString('vi-VN') : '—'}</td><td className="num">{usd(l.usd)}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

/** Ghi giua thang nay thi so o day nho hon muc Ngan sach. */
function Since({keys}: {keys: KeySpend[]}) {
  const from = keys.flatMap(k => k.from ?? []).sort()[0];
  const first = `${new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7)}-01`;
  return from && from > first ? <div className="note" style={{margin: 0}}>Bảng này chỉ ghi từ {dmy(from)}. Tiền tháng này ở mục Ngân sách tính cả các ngày trước đó nên lớn hơn.</div> : null;
}

export function Ai({days}: {days: string}) {
  const {data, error, reload} = useLoad<AiView>(`/ai?days=${days}`);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      <Card title="Tình trạng và số dư">
        <div className="tw"><table className="tbl">
          <thead><tr><th>Dịch vụ</th><th>Dùng cho</th><th>Tình trạng</th><th>Số dư</th><th>Key</th></tr></thead>
          <tbody>{data.providers.map(p => <tr key={p.name}><td><b>{p.name}</b></td><td>{p.use}</td><td><B b={p.state} />{p.note && <div className="note" style={{margin: 0}}>{p.note}</div>}</td><td>{p.balance ?? <span className="masked">không đọc được</span>}</td><td><B b={p.keySet ? {tone: 'ok', text: 'Đã đặt'} : {tone: 'bad', text: 'Chưa đặt'}} /></td></tr>)}</tbody>
        </table></div>
        <div className="note">Giá trị key không bao giờ hiện ở đây; đổi key vẫn làm bằng lệnh trên máy quản trị. Ví RunningHub dùng chung cho bản chính và v1.</div>
      </Card>
      <h2 className="sech">Chi tiêu của từng key trên {data.site}</h2>
      <div className="two">{data.keys.map((k, i) => <Key key={i} k={k} span={SPAN[days] ?? ''} />)}</div>
      <Since keys={data.keys} />
      <div className="note" style={{margin: 0}}>Hai nhà cung cấp không cho đọc chi tiêu từng key qua API, nên app tự cộng mỗi lượt gọi. RunningHub là số tiền họ trả về theo từng lượt; OpenAI tính theo token và bảng giá, có thể lệch chút so với hoá đơn. Chỉ đếm lượt chạy xong, có cả lượt bot tự kiểm tra; lượt lỗi xem ở tab Lượt gọi và lỗi.</div>
      <div className="note" style={{margin: 0}}>Trang Billing của OpenAI là tiền của cả ví, gồm bản chính, bản v1 và các lần chạy thử, nên lớn hơn số ở đây.</div>
    </>
  );
}
