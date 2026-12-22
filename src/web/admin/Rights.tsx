import {useState} from 'react';
import type {ApprovalKind, PrivacyRow, SongReportRow} from '../../shared/admin';
import {APPROVAL_LABEL} from '../../shared/admin';
import {api, B, Card, day, Empty, Err, Loading, useAction, useLoad, when} from './ui';

function Song({r, onChange}: {r: SongReportRow; onChange: () => void}) {
  const act = useAction();
  const [text, setText] = useState('');
  const p = r.pending;
  const post = (path: string, body: unknown) => act.run(async () => {
    await api(path, body);
    setText('');
    onChange();
  });
  const propose = (kind: ApprovalKind) => post('/approvals', {kind, target: r.orderId, reason: text});
  return (
    <div className="card">
      <h2><span className="mono">{r.orderId}</span> <B b={r.state} /></h2>
      <div className="src">{r.reporters} người báo cáo · gần nhất {when(r.lastAt)}</div>
      <div className="row">{r.reasons.map(x => <span key={x.label} className="b warn">{x.label}{x.n > 1 ? ` ×${x.n}` : ''}</span>)}</div>
      {r.notes.map((n, i) => <div key={i} className="pre" style={{marginTop: 8}}>“{n}”</div>)}
      <div className="row" style={{marginTop: 10}}>{r.listenUrl ? <a className="btn" href={r.listenUrl} target="_blank" rel="noreferrer">Nghe trên link chia sẻ</a> : <span className="note" style={{margin: 0}}>Link chia sẻ đang tắt nên không nghe được từ đây.</span>}</div>
      {p ? (
        <div style={{marginTop: 12}}>
          <div className="callout">{p.createdBy} đề nghị: <b>{APPROVAL_LABEL[p.kind]}</b>. {p.reason}</div>
          {p.canDecide ? (
            <>
              <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 8}}><textarea aria-label="Lý do" placeholder="Lý do (bắt buộc khi từ chối)" value={text} onChange={e => setText(e.target.value)} /></div>
              <div className="row" style={{marginTop: 8}}><button className="btn ok" disabled={act.busy} onClick={() => post(`/approvals/${p.id}/decide`, {decision: 'approve', reason: text})}>Duyệt</button><button className="btn bad" disabled={act.busy} onClick={() => post(`/approvals/${p.id}/decide`, {decision: 'reject', reason: text})}>Từ chối</button></div>
            </>
          ) : <div className="note">Chờ một người khác có ủy quyền duyệt.</div>}
        </div>
      ) : r.state.text !== 'Khách đã xoá' && (
        <>
          <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 10}}><textarea aria-label="Lý do đề nghị" placeholder="Lý do đề nghị" value={text} onChange={e => setText(e.target.value)} /></div>
          <div className="row" style={{marginTop: 8}}>{r.state.text !== 'Đã gỡ' && <button className="btn bad" disabled={act.busy} onClick={() => propose('song_hide')}>Đề nghị gỡ</button>}<button className="btn" disabled={act.busy} onClick={() => propose('song_clear')}>{r.removed ? 'Đề nghị mở lại, không vi phạm' : 'Đề nghị giữ, không vi phạm'}</button></div>
        </>
      )}
      <Err text={act.error} />
    </div>
  );
}

export function Reports() {
  const {data, error, reload} = useLoad<SongReportRow[]>('/reports');
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      <div className="callout">Gỡ là chặn trên link chia sẻ; chủ bài vẫn giữ tệp của mình. Gỡ hoặc giữ đều cần người thứ hai duyệt.</div>
      {data.length ? <div className="grid" style={{gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,360px),1fr))'}}>{data.map(r => <Song key={r.orderId} r={r} onChange={reload} />)}</div> : <div className="card"><Empty>Chưa có bài nào bị báo cáo.</Empty></div>}
    </>
  );
}

export function Privacy() {
  const {data, error, reload} = useLoad<PrivacyRow[]>('/privacy');
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <Card title="Yêu cầu dữ liệu cá nhân" code="RT2" src="Nguồn: users, data_exports. Hệ thống tự xử lý khi tới hạn; màn này để theo dõi.">
      {!data.length ? <Empty>Không có yêu cầu nào.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Khách</th><th>Yêu cầu</th><th>Lúc</th><th>Tự xoá ngày</th></tr></thead>
          <tbody>{data.map((r, i) => <tr key={i}><td className="masked">{r.customer}</td><td>{r.what}</td><td>{when(r.at)}</td><td>{r.dueAt ? <span className={`due ${r.dueAt < Date.now() ? 'late' : ''}`}>{day(r.dueAt)}{r.dueAt < Date.now() ? ' · quá hạn' : ''}</span> : '—'}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}
