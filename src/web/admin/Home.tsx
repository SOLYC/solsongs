import type {HomeBlock, HomeView} from '../../shared/admin';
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

export function Home({days}: {days: string}) {
  const {data, error, reload} = useLoad<HomeView>(`/home?days=${days}`);
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      {!!data.alerts.length && <div className="alerts">{data.alerts.map(a => <div key={a.text} className={`alert ${a.tone}`}><span className="tag">{a.tag}</span>{a.text}{a.go && <a href={`#${a.go}`}>Xem</a>}</div>)}</div>}
      <div className="card">
        <h2>Việc của tôi <span className="b info">{data.taskTotal}</span></h2>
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
      <div className="grid">{data.blocks.map(b => <Block key={b.code} b={b} at={data.at} />)}</div>
    </>
  );
}
