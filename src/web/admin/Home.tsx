import {type HomeBlock, type HomeView, type Overview, USD_VND} from '../../shared/admin';
import {HBars, pct} from './Reports';
import {ago, go, Loading, time, useLoad, vnd, when} from './ui';

function Block({b, at}: {b: HomeBlock; at: number}) {
  const max = Math.max(1, ...(b.bars ?? []).map(x => x.v));
  return (
    <div className="card">
      <h2><span className="code">{b.code}</span>{b.name}</h2>
      {b.src ? <div className="src">Nguồn: {b.src} · cập nhật {time(at)}</div> : <div className="nosrc" style={{marginTop: 10}}><b>Chưa có nguồn</b>{b.note}</div>}
      {b.kpis && <div className="kpis">{b.kpis.map(x => <div className="kpi" key={x.l}><div className="v">{x.v}</div><div className="l">{x.l}</div></div>)}</div>}
      {b.bars && (
        <>
          <div className="bars" role="img" aria-label={`Thu theo ngày: ${b.bars.map(x => `${x.label}: ${vnd(x.v)}`).join(', ')}`}>
            {b.bars.map((x, i) => <div key={i} title={`Ngày ${x.label}: ${vnd(x.v)}`} className={i === b.bars!.length - 1 ? 'cur' : ''} style={{height: `${Math.max(x.v ? 4 : 1, (x.v / max) * 100)}%`}} />)}
          </div>
          <div className="bars-x">{b.bars.map((x, i) => <span key={i}>{b.bars!.length <= 10 || i % 5 === 4 ? x.label : ''}</span>)}</div>
        </>
      )}
      {!!b.rows?.length && (
        <div className="tw"><table className="tbl"><tbody>
          {b.rows.map(r => <tr key={r.id} className="click" onClick={() => go(`orders/${r.id}`)}><td className="mono">{r.id}</td><td>{r.text}</td><td className="num">{ago(r.at)}</td></tr>)}
        </tbody></table></div>
      )}
      {b.src && b.note && <div className="note">{b.note}</div>}
      {b.go && <div style={{marginTop: 10}}><a className="more" href={`#${b.go}`}>Mở danh sách ›</a></div>}
    </div>
  );
}

/** "+12 so với kỳ trước"; khong co ky truoc de so thi bo. */
function Delta({now, prev, rate}: {now: number; prev: number; rate?: boolean}) {
  if (!prev || now === prev) return null;
  const d = rate ? `${Math.round(((now - prev) / prev) * 100)}%` : (now - prev).toLocaleString('vi-VN');
  return <div className={`d ${now > prev ? 'up' : 'down'}`}>{now > prev ? '+' : ''}{d} so với kỳ trước</div>;
}
const K = ({v, l, children}: {v: string | number; l: string; children?: React.ReactNode}) => <div className="kpi"><div className="v">{typeof v === 'number' ? v.toLocaleString('vi-VN') : v}</div><div className="l">{l}</div>{children}</div>;

function Top({o: {orders: o, money: m, customers: u}}: {o: Overview}) {
  const cost = m ? Math.round(m.aiUsd * USD_VND) : 0;
  return (
    <>
      {o && (
        <div className="card">
          <h2>Đơn hàng</h2>
          <div className="kpis" style={{marginTop: 8}}>
            <K v={o.made} l="bài đã tạo"><Delta now={o.made} prev={o.prevMade} /></K><K v={o.paid} l="đơn đã trả tiền"><Delta now={o.paid} prev={o.prevPaid} /></K><K v={o.running} l="đang xử lý lúc này" />
            <K v={pct(o.delivered, o.paid)} l="đơn trả tiền đã giao đủ" /><K v={pct(o.failed, o.made)} l="bài tạo bị lỗi" /><K v={pct(o.refunded, o.paid)} l="đơn có hoàn tiền" />
          </div>
          <HBars rows={[['Video', o.video, `${o.video} đơn`], ['Music Only', o.paid - o.video, `${o.paid - o.video} đơn`]]} />
          <div className="note">Đơn Video: có mua Video bạn hát hoặc Video ảnh. Còn lại là Music Only.</div>
        </div>
      )}
      {(m || u) && (
        <div className={m && u ? 'two' : ''}>
          {m && (
            <div className="card">
              <h2>Tiền</h2>
              <div className="kpis" style={{marginTop: 8}}><K v={vnd(m.revenue)} l="doanh thu"><Delta now={m.revenue} prev={m.prevRevenue} rate /></K><K v={vnd(cost)} l="chi phí AI" /><K v={vnd(m.revenue - m.refunded - cost - m.fixedVnd)} l="lợi nhuận tạm tính" /></div>
              <div className="note">Lợi nhuận = doanh thu − hoàn tiền − chi phí AI − máy chủ, phí cổng và nhân sự.{m.fixedMissing ? ' Còn khoản chưa nhập nên lợi nhuận thật có thể thấp hơn.' : ''}</div>
              <a className="more" href="#money">Xem tài chính ›</a>
            </div>
          )}
          {u && (
            <div className="card">
              <h2>Khách hàng</h2>
              <div className="kpis" style={{marginTop: 8}}><K v={u.fresh} l="khách mới đăng ký"><Delta now={u.fresh} prev={u.prevFresh} /></K><K v={u.returning} l="khách quay lại" /><K v={pct(u.returning, u.paying)} l="tỷ lệ quay lại" /></div>
              <div className="note">Khách quay lại: trả tiền trong kỳ và đã trả từ hai đơn trở lên.</div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function Home({days}: {days: string}) {
  const {data, error, reload} = useLoad<HomeView>(`/home?days=${days}`);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      {!!data.alerts.length && <div className="alerts">{data.alerts.map(a => <div key={a.text} className={`alert ${a.tone}`}><span className="tag">{a.tag}</span>{a.text}{a.go && <a href={`#${a.go}`}>Xem</a>}</div>)}</div>}
      <Top o={data.overview} />
      <div className="card">
        <h2>Việc cần làm <span className="b info">{data.taskTotal}</span></h2>
        <div className="src">Sắp theo mức ảnh hưởng rồi việc chờ lâu nhất.</div>
        {!data.tasks.length && <div className="empty">Không có việc nào đang chờ bạn.</div>}
        <div className="tasks">
          {data.tasks.map((t, i) => (
            <div className="task" key={i}>
              <span className={`b ${t.tone}`}>{t.tag}</span>
              <span><span className="t">{t.title}</span><div className="s">{t.sub}</div></span>
              <span className="due" title={t.at ? when(t.at) : undefined}>{t.at ? `chờ ${ago(t.at)}` : ''}</span>
              <button className="btn" onClick={() => go(t.go)}>Mở</button>
            </div>
          ))}
        </div>
      </div>
      {!!data.blocks.length && <div className="grid">{data.blocks.map(b => <Block key={b.code} b={b} at={data.at} />)}</div>}
    </>
  );
}
