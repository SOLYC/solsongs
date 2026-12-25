import {useState} from 'react';
import type {FileList, MakeView, Me, ReviewRow} from '../../shared/admin';
import {ago, api, B, can, Card, Empty, Err, go, Loading, useAction, useLoad, when} from './ui';

const mb = (n: number | null) => (n ? `${(n / 1e6).toLocaleString('vi-VN', {maximumFractionDigits: 1})} MB` : '—');
const Id = ({id, me}: {id: string; me: Me}) => (can(me, 'O02') ? <a className="link mono" href={`#orders/${id}`}>{id}</a> : <span className="mono">{id}</span>);

export function Make({me}: {me: Me}) {
  const {data, error, reload} = useLoad<MakeView>('/make');
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <Card title="Tiến độ từng công đoạn" src={me.role === 'VH' ? 'Chỉ đơn được giao cho bạn.' : 'Mọi đơn đang chạy, chờ lâu nhất ở trên.'} extra={<button className="btn" style={{marginLeft: 'auto'}} onClick={() => void reload()}>Tải lại</button>}>
      <Err text={error} />
      <div className="board">{data.lanes.map(l => (
        <section className="lane" key={l.name}>
          <h3>{l.name}<span>{l.total}</span></h3>
          {l.jobs.map(j => (
            <button className="job" key={j.id} onClick={() => go(l.name === 'Chờ kiểm duyệt' && can(me, 'M02') ? 'review' : `orders/${j.id}`)}>
              <b className="mono">{j.id}</b><B b={j.badge} /><span className={`mt ${j.dueAt && j.dueAt < Date.now() ? 'late' : ''}`}>{ago(j.at)}{j.dueAt && j.dueAt < Date.now() ? ` · quá hạn ${ago(j.dueAt)}` : ''}</span>
            </button>
          ))}
          {!l.jobs.length && <span className="note">Trống</span>}
          {l.total > l.jobs.length && <span className="note">và {l.total - l.jobs.length} đơn nữa</span>}
        </section>
      ))}</div>
      <div className="note">Hạn giao: bài hát 15 phút từ lúc tạo, acoustic 15 phút từ lúc trả tiền, video bạn hát 60 phút từ lúc khách bấm quay.</div>
    </Card>
  );
}

function Held({r, me, onDone}: {r: ReviewRow; me: Me; onDone: (msg: string) => void}) {
  const act = useAction();
  const [ask, setAsk] = useState(false);
  const [open, setOpen] = useState(false);
  const send = (how: 'ok' | 'reshoot') => act.run(async () => {
    await api(`/review/${r.id}`, {how});
    onDone(how === 'ok' ? `Đang giao video của đơn ${r.id} cho khách.` : `Đơn ${r.id} đang quay lại ${r.clips.length} đoạn.`);
  });
  return (
    <div className="card">
      <h2><Id id={r.id} me={me} /> Video bạn hát <span className="due" style={{marginLeft: 'auto'}}>chờ {ago(r.at)}</span></h2>
      <div className="src">Dài {Math.round(r.dur)} giây. Không ai duyệt thì tự giao lúc {when(r.autoAt)}.</div>
      <div className="row">{r.clips.map(c => <span className="b warn" key={c.n}>Đoạn {c.n}: {c.why}</span>)}</div>
      {r.videoUrl ? (open ? <video className="held" src={r.videoUrl} controls autoPlay playsInline /> : <div className="row" style={{marginTop: 10}}><button className="btn" onClick={() => setOpen(true)}>Xem video</button><span className="note" style={{margin: 0}}>Nhật ký ghi lại ai đã xem.</span></div>)
        : <div className="note">Bản thử không mở video của khách.</div>}
      {!ask ? <div className="row" style={{marginTop: 10}}><button className="btn ok" disabled={act.busy} onClick={() => send('ok')}>Giao cho khách</button><button className="btn" disabled={act.busy} onClick={() => setAsk(true)}>Quay lại {r.clips.length} đoạn</button></div> : (
        <div className="callout warn" style={{marginTop: 10}}>Quay lại tốn khoảng ${r.reshootUsd.toFixed(2)} và khách phải chờ thêm.
          <div className="row" style={{marginTop: 8}}><button className="btn pri" disabled={act.busy} onClick={() => send('reshoot')}>Quay lại</button><button className="btn" disabled={act.busy} onClick={() => setAsk(false)}>Thôi</button></div>
        </div>
      )}
      <Err text={act.error} />
    </div>
  );
}
export function Review({me}: {me: Me}) {
  const {data, error, reload} = useLoad<ReviewRow[]>('/review');
  const [msg, setMsg] = useState('');
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      <div className="callout">Khách nhận sản phẩm tự động. Chỉ video máy đo thấy miệng có thể lệch tiếng mới dừng ở đây chờ người duyệt.</div>
      {msg && <div className="okmsg" role="status">{msg}</div>}
      {data.length ? data.map(r => <Held key={r.id} r={r} me={me} onDone={m => { setMsg(m); void reload(); }} />) : <div className="card"><Empty>Không có video nào chờ duyệt.</Empty></div>}
    </>
  );
}

export function Files({me, query}: {me: Me; query: URLSearchParams}) {
  const page = Number(query.get('page')) || 0;
  const q = query.get('q') ?? '';
  const [typed, setTyped] = useState(q);
  const {data, error, reload} = useLoad<FileList>(`/files?page=${page}&q=${encodeURIComponent(q)}`);
  return (
    <Card title="Tệp đã tạo" src="Mới nhất trước. Mỗi lần khách tạo lại là một phiên bản riêng, bản cũ vẫn giữ.">
      <form className="filters" onSubmit={e => { e.preventDefault(); go(typed.trim() ? `files?q=${encodeURIComponent(typed.trim())}` : 'files'); }}><input aria-label="Mã đơn" placeholder="Mã đơn" value={typed} onChange={e => setTyped(e.target.value)} /><button className="btn">Tìm</button>{q && <button type="button" className="link" onClick={() => { setTyped(''); go('files'); }}>Bỏ tìm</button>}</form>
      <Err text={error} />
      {!data ? (error ? <button className="btn" onClick={reload}>Thử lại</button> : <Empty>Đang tải…</Empty>) : !data.rows.length ? <Empty>Chưa có tệp nào.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Đơn</th><th>Phiên bản</th><th>Loại</th><th>Tạo lúc</th><th className="num">Dung lượng</th><th>Đang dùng</th></tr></thead>
          <tbody>{data.rows.map((f, i) => <tr key={i}><td><Id id={f.orderId} me={me} /></td><td>{f.name}{f.note && <div className="note" style={{margin: 0}}>{f.note}</div>}</td><td>{f.kind}</td><td>{when(f.at)}</td><td className="num">{mb(f.size)}</td><td>{f.inUse ? <B b={{tone: 'ok', text: 'Khách đang dùng'}} /> : '—'}</td></tr>)}</tbody>
        </table></div>
      )}
      {data && (page > 0 || data.more) && <div className="pager"><span>Trang {page + 1}</span><div className="row"><button className="btn" disabled={!page} onClick={() => go(`files?page=${page - 1}`)}>‹ Trước</button><button className="btn" disabled={!data.more} onClick={() => go(`files?page=${page + 1}`)}>Sau ›</button></div></div>}
      <div className="note">Dung lượng bài hát chỉ có từ bản này trở đi, bài cũ hiện gạch ngang.</div>
    </Card>
  );
}
