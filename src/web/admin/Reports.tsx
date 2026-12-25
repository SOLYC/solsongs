import type {ReactNode} from 'react';
import {type CostRow, KIND, type MoneyView, type StatsBy, type StatsView, USD_VND} from '../../shared/admin';
import {B, Card, Empty, go, KV, Loading, Seg, useLoad, vnd, when} from './ui';

export const usd = (n: number) => `$${n.toFixed(2)}`;
export const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toLocaleString('vi-VN', {maximumFractionDigits: 1})}%` : '—');
const mins = (ms: number | null) => (ms === null ? '—' : ms < 60_000 ? `${Math.round(ms / 1000)} giây` : `${Math.floor(ms / 60_000)} phút ${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}`);

/** Thanh ngang: nhan, gia tri de ve, chu ben phai. */
export function HBars({rows}: {rows: [string, number, ReactNode][]}) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return <div className="hb">{rows.map(([l, v, t]) => [<span key={`l${l}`}>{l}</span>, <span key={`m${l}`} className="meter"><i style={{width: `${(v / max) * 100}%`}} /></span>, <span key={`t${l}`} className="num">{t}</span>])}</div>;
}

export function Money({days}: {days: string}) {
  const {data: m, error, reload} = useLoad<MoneyView>(`/money?days=${days}`);
  if (!m) return <Loading error={error} reload={reload} />;
  const ai = m.ai.reduce((n, r) => n + r.usd, 0);
  const profit = m.revenue - m.refunded - ai * USD_VND - m.fixed.reduce((n, f) => n + (f.vnd ?? 0), 0);
  const gaps = m.fixed.some(f => f.vnd === null || f.part);
  const since = m.spendFrom?.split('-').reverse().join('/');
  return (
    <div className="two">
      <Card title="Lãi lỗ tạm tính">
        <div style={{marginTop: 8}}><KV rows={[
          ['Doanh thu', vnd(m.revenue)], ['Hoàn tiền', `−${vnd(m.refunded)}`], ['Chi phí AI', `−${vnd(Math.round(ai * USD_VND))}`],
          ...m.ai.map(r => [<span key={r.label} style={{paddingLeft: 14}}>{r.label}</span>, usd(r.usd)] as [ReactNode, ReactNode]),
          ...m.fixed.map(f => [f.label, f.vnd === null ? <B key={f.label} b={{tone: 'warn', text: 'Chưa nhập'}} /> : <span key={f.label}>−{vnd(f.vnd)}{f.part && <> <B b={{tone: 'warn', text: 'nhập một phần'}} /></>}</span>] as [ReactNode, ReactNode]), [<b key="p">Lợi nhuận tạm tính</b>, <b key="v">{vnd(Math.round(profit))}</b>],
        ]} /></div>
        <div className="note">Quy đổi 1 USD = {USD_VND.toLocaleString('vi-VN')}đ. Khoản nhập tay chia đều theo ngày.{gaps ? ' Còn khoản chưa nhập nên lợi nhuận thật có thể thấp hơn.' : ''}{since ? ` Tiền viết lời và tách giọng chỉ ghi từ ${since}.` : ' Tiền viết lời và tách giọng chưa có số.'}</div>
      </Card>
      <div className="col">
        <Card title="Doanh thu theo dịch vụ">{m.products.length ? <HBars rows={m.products.map(p => [p.label, p.vnd, vnd(p.vnd)])} /> : <Empty>Chưa có doanh thu trong kỳ.</Empty>}</Card>
        <Card title="Chi phí trung bình mỗi bài hát"><div className="kpis" style={{marginTop: 8}}><div className="kpi"><div className="v">{m.avgSongUsd === null ? '—' : `$${m.avgSongUsd.toFixed(3)}`}</div><div className="l">tiền tạo nhạc mỗi bài, tính trên {m.songs} bài</div></div></div><div className="note">Gồm cả lượt tạo lại và acoustic, chưa gồm viết lời và video.</div></Card>
      </div>
    </div>
  );
}

const BY: [StatsBy, string][] = [['day', 'Theo ngày'], ['month', 'Theo tháng'], ['quarter', 'Theo quý']];
const SPAN: Record<StatsBy, string> = {day: '14 ngày gần nhất', month: '12 tháng gần nhất', quarter: '8 quý gần nhất'};
export function Stats({query}: {query: URLSearchParams}) {
  const by = BY.find(b => b[0] === query.get('by'))?.[0] ?? 'day';
  const {data: s, error, reload} = useLoad<StatsView>(`/stats?by=${by}`);
  const max = Math.max(1, ...(s?.series ?? []).map(x => x.vnd));
  return (
    <>
      <div className="row"><Seg value={by} items={BY} onPick={v => go(`stats?by=${v}`)} /><a className="btn" href={`/api/admin/stats/export?by=${by}`} download>Xuất CSV</a></div>
      {!s ? <Loading error={error} reload={reload} /> : (
        <>
          <Card title={`Doanh thu ${SPAN[by]}`}>
            <div className="kpis" style={{marginTop: 8}}><div className="kpi"><div className="v">{vnd(s.series.reduce((n, x) => n + x.vnd, 0))}</div><div className="l">tổng cả kỳ</div></div></div>
            <div className="bars" role="img" aria-label={s.series.map(x => `${x.label}: ${vnd(x.vnd)}`).join(', ')}>{s.series.map((x, i) => <div key={x.label} className={i === s.series.length - 1 ? 'cur' : ''} title={`${x.label}: ${vnd(x.vnd)}, ${x.orders} đơn`} style={{height: `${Math.max(x.vnd ? 4 : 1, (x.vnd / max) * 100)}%`}} />)}</div>
            <div className="bars-x">{s.series.map((x, i) => <span key={x.label}>{by === 'day' && i % 2 ? '' : x.label}</span>)}</div>
          </Card>
          <div className="two">
            <Card title="Số đơn theo dịch vụ" src={SPAN[by]}>{s.products.length ? <HBars rows={[...s.products].sort((a, b) => b.orders - a.orders).map(p => [p.label, p.orders, `${p.orders} đơn`])} /> : <Empty>Chưa có đơn trả tiền.</Empty>}</Card>
            <Card title="Từ lúc tạo bài tới lúc trả tiền" src={SPAN[by]}>
              <HBars rows={[['Tạo bài xong', s.funnel.ready, `${s.funnel.ready} bài`], ['Bấm thanh toán', s.funnel.clicked, `${s.funnel.clicked} (${pct(s.funnel.clicked, s.funnel.ready)})`], ['Đã trả tiền', s.funnel.paid, `${s.funnel.paid} (${pct(s.funnel.paid, s.funnel.ready)})`]]} />
              <div className="note">Số người xem trang mà chưa tạo bài chưa đo, vì cần xin đồng ý của khách trước.</div>
            </Card>
          </div>
          <Card title="Lợi nhuận theo sản phẩm" src={SPAN[by]}>
            {!s.profit.length ? <Empty>Chưa có đơn trả tiền.</Empty> : (
              <div className="tw"><table className="tbl">
                <thead><tr><th>Sản phẩm</th><th className="num">Số đơn</th><th className="num">Doanh thu</th><th className="num">Chi phí AI mỗi đơn</th><th className="num">Lãi gộp mỗi đơn</th></tr></thead>
                <tbody>{s.profit.map(p => <tr key={p.label}><td>{p.label}</td><td className="num">{p.orders}</td><td className="num">{vnd(p.vnd)}</td><td className="num">{p.aiUsd === null ? 'chưa đo được' : usd(p.aiUsd)}</td><td className="num">{p.aiUsd === null ? '—' : vnd(Math.round(p.vnd / p.orders - p.aiUsd * USD_VND))}</td></tr>)}</tbody>
              </table></div>
            )}
            <div className="note">Chưa trừ chi phí của các bài tạo xong mà khách không mua, và tiền viết lời. Karaoke và Video ảnh không ghi chi phí theo từng đơn.</div>
          </Card>
          <Card title="Hiệu quả dùng API" src={SPAN[by]}>
            <div className="kpis" style={{marginTop: 8}}>{[[s.ai.usd ? vnd(Math.round(s.ai.vnd / s.ai.usd)) : '—', 'doanh thu trên mỗi 1 USD tiền AI'], [s.ai.orders ? usd(s.ai.usd / s.ai.orders) : '—', 'tiền AI trên mỗi đơn trả tiền'], [pct(s.ai.wasteUsd, s.ai.usd), `tiền AI vào ${s.ai.wasteSongs} bài khách không mua`]].map(([v, l]) => <div className="kpi" key={l}><div className="v">{v}</div><div className="l">{l}</div></div>)}</div>
          </Card>
          <Card title="Hiệu suất xử lý" src={SPAN[by]}>
            <div className="kpis" style={{marginTop: 8}}>{[[mins(s.speed.songMs), `tạo xong bài hát, ở giữa, trên ${s.speed.songs} bài`], [mins(s.speed.videoMs), `quay xong video bạn hát, ở giữa, trên ${s.speed.videos} video`], [s.speed.onTime === null ? '—' : pct(s.speed.onTime, 1), 'xong đúng hạn']].map(([v, l]) => <div className="kpi" key={l}><div className="v">{v}</div><div className="l">{l}</div></div>)}</div>
            <div className="note">Hạn: bài hát 15 phút, video bạn hát 60 phút. Chỉ tính cái đã xong.</div>
          </Card>
        </>
      )}
    </>
  );
}

export function Costs({days}: {days: string}) {
  const {data, error, reload} = useLoad<CostRow[]>(`/costs?days=${days}`);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <Card title="Đơn tốn nhiều nhất" src="Tối đa 50 đơn tạo trong kỳ. Chưa gồm tiền viết lời, vì khoản đó chỉ ghi theo ngày.">
      {!data.length ? <Empty>Chưa có đơn nào tốn tiền trong kỳ.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Đơn</th><th>Lúc</th><th>Loại</th><th className="num">Nhạc</th><th className="num">Video</th><th className="num">Tổng</th><th className="num">Khách trả</th></tr></thead>
          <tbody>{data.map(r => <tr key={r.id} className="click" onClick={() => go(`orders/${r.id}`)}><td><a className="link mono" href={`#orders/${r.id}`} onClick={e => e.stopPropagation()}>{r.id}</a></td><td>{when(r.at)}</td><td><B b={KIND[r.kind]} /></td><td className="num">{usd(r.music)}</td><td className="num">{r.video ? usd(r.video) : '—'}</td><td className="num"><b>{usd(r.music + r.video)}</b></td><td className="num">{r.paid ? vnd(r.paid) : 'Chưa trả'}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}
