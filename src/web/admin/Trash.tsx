import {type ReactNode, useEffect, useRef, useState} from 'react';
import type {SongInfo, TrashResult, TrashView} from '../../shared/admin';
import {api, Card, Empty, Err, Loading, useAction, useLoad, when} from './ui';

export type Pick = {id: string; song: SongInfo; paid: number};
const dur = (sec: number | null) => (sec ? `, ${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}` : '');
const VIDEO: Record<string, string> = {sing: 'Video bạn hát', '9:16': 'Video ảnh dọc', '16:9': 'Video ảnh ngang'};
const about = (s: SongInfo) => (s.takes ? [s.occasion, `${s.takes} bản${dur(s.sec)}`, s.videos.length ? 'có video' : null].filter(Boolean).join(' · ') : 'Chưa tạo ra bài');

function Thumb({id, song, tag = true}: {id: string; song: SongInfo; tag?: boolean}) {
  const [bad, setBad] = useState(false);
  return (
    <span className="th">
      {song.cover && !bad ? <img src={`/api/admin/orders/${id}/cover`} alt="" loading="lazy" onError={() => setBad(true)} /> : song.playable ? 'Không có ảnh' : 'Đã che'}
      {tag && !!song.videos.length && <i>Video</i>}
    </span>
  );
}
export function Song({id, song, note}: {id: string; song: SongInfo; note?: ReactNode}) {
  return <span className="it"><Thumb id={id} song={song} /><span><b>{song.title ?? '(chưa có tên)'}</b><span className="note">{about(song)}</span>{note}</span></span>;
}

/** Hop thoai cua trinh duyet: tu giu tieu diem va dong bang Esc. */
function Dialog({label, onClose, children}: {label: string; onClose: () => void; children: ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return <dialog ref={ref} aria-label={label} onClose={onClose} onClick={e => e.target === ref.current && ref.current?.close()}><div className="in">{children}</div></dialog>;
}

export function Preview({o, onClose, onDelete}: {o: Pick & {createdAt: number}; onClose: () => void; onDelete: () => void}) {
  const {id, song} = o;
  const takes = [...Array.from({length: song.takes}, (_, i) => [String(i), `Bản ${i + 1}`]), ...(song.acoustic ? [['acoustic', 'Bản acoustic']] : [])];
  return (
    <Dialog label="Nghe và xem bài" onClose={onClose}>
      <h2>{song.title ?? '(chưa có tên)'}</h2>
      <div className="see">
        <Thumb id={id} song={song} tag={false} />
        <div>
          {!takes.length ? <div className="note">Đơn này chưa có bài để nghe.</div> : !song.playable ? <div className="note">Bản thử che tên, ảnh và không mở bài của khách.</div>
            : takes.map(([n, l]) => <div key={n}><div className="note">{l}</div><audio controls preload="none" src={`/api/admin/orders/${id}/audio/${n}`} aria-label={l} /></div>)}
        </div>
      </div>
      {song.playable && song.videos.map(v => <div key={v}><div className="note">{VIDEO[v]}</div><video controls playsInline preload="none" src={`/api/admin/orders/${id}/clip/${v.replace(':', 'x')}`} aria-label={VIDEO[v]} /></div>)}
      <div className="note">{about(song)} · {when(o.createdAt)} · <span className="mono">{id}</span></div>
      {song.playable && !!takes.length && <div className="note">Nhật ký ghi lại ai đã nghe, xem.</div>}
      <div className="row" style={{marginTop: 12}}><button className="btn bad" onClick={onDelete}>Xoá đơn này</button><button className="btn" onClick={onClose}>Đóng</button></div>
    </Dialog>
  );
}

export function Remove({list, onClose, onDone}: {list: Pick[]; onClose: () => void; onDone: (msg: string) => void}) {
  const act = useAction();
  const [what, setWhat] = useState<'all' | 'video'>('all');
  const [ok, setOk] = useState(false);
  const [reason, setReason] = useState('');
  const videos = list.filter(o => o.song.videos.length);
  const target = what === 'video' ? videos : list;
  const paid = target.filter(o => o.paid > 0).length;
  const run = () => act.run(async () => {
    const r = await api<TrashResult>('/trash', {ids: target.map(o => o.id), what, reason, paidOk: ok});
    const skip = r.skipped.length ? ` Chưa xoá ${r.skipped.length} đơn: ${r.skipped.map(s => `${s.id} (${s.why})`).join('; ')}.` : '';
    onDone(`${r.done ? (what === 'video' ? `Đã xoá video của ${r.done} đơn, giữ lại bài hát.` : `Đã xoá ${r.done} đơn.`) + ' Khôi phục được ở mục Đã xoá.' : ''}${skip}`.trim());
  });
  return (
    <Dialog label="Xác nhận xoá" onClose={onClose}>
      <h2>Xoá {target.length} đơn?</h2>
      <div className="strip">{target.map(o => <Song key={o.id} id={o.id} song={o.song} />)}</div>
      {!!videos.length && (
        <div role="radiogroup" aria-label="Xoá gì">
          <label className="op"><input type="radio" name="what" checked={what === 'all'} onChange={() => setWhat('all')} /><b>Cả bài hát và video</b></label>
          <label className="op"><input type="radio" name="what" checked={what === 'video'} onChange={() => setWhat('video')} /><span><b>Chỉ video</b><span className="note">Giữ lại bài hát{videos.length < list.length ? `, chỉ áp dụng cho ${videos.length} đơn có video` : ''}</span></span></label>
        </div>
      )}
      {!!paid && <div className="callout bad"><b>{paid} đơn khách đã trả tiền.</b> {what === 'video' ? 'Xoá xong khách không xem, không tải được video nữa.' : 'Xoá xong khách không nghe, không tải được nữa.'} Tiền không tự hoàn.<label className="op"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />Tôi vẫn muốn xoá cả các đơn này</label></div>}
      <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 10}}><input aria-label="Lý do xoá" placeholder="Lý do (không ghi thông tin khách)" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
      <div className="note">{what === 'video' ? 'Khách mất video ngay.' : 'Link nghe tắt ngay.'} Trong 7 ngày vẫn khôi phục được. Nhật ký ghi lại ai xoá.</div>
      <Err text={act.error} />
      <div className="row" style={{marginTop: 12}}><button className="btn bad" disabled={act.busy || reason.trim().length < 5 || (!!paid && !ok)} onClick={run}>{act.busy ? 'Đang xoá…' : 'Xoá'}</button><button className="btn" disabled={act.busy} onClick={onClose}>Thôi</button></div>
    </Dialog>
  );
}

const left = (at: number) => { const h = Math.max(0, Math.ceil((at - Date.now()) / 3600_000)); return h > 24 ? `${Math.ceil(h / 24)} ngày` : `${h} giờ`; };
export function Trash() {
  const {data, error, reload, setData} = useLoad<TrashView>('/trash');
  const act = useAction();
  const [msg, setMsg] = useState('');
  if (!data) return <Loading error={error} reload={reload} />;
  return (
    <>
      <Err text={act.error || error} />
      {msg && <div className="okmsg" role="status">{msg}</div>}
      <Card title="Đã xoá, còn khôi phục được">
        {!data.rows.length ? <Empty>Chưa xoá gì.</Empty> : (
          <div className="tw"><table className="tbl">
            <thead><tr><th>Bài hát</th><th>Đã xoá</th><th>Người xoá</th><th>Lý do</th><th>Xoá hẳn sau</th><th /></tr></thead>
            <tbody>{data.rows.map(r => (
              <tr key={r.id}>
                <td>{r.song ? <Song id={r.orderId} song={r.song} note={<span className="note mono">{r.orderId}</span>} /> : <span className="mono">{r.orderId}</span>}</td>
                <td>{when(r.at)}<div className="note" style={{margin: 0}}>{r.what === 'all' ? 'Bài hát và video' : 'Chỉ video'}</div></td><td>{r.by}</td><td>{r.reason}</td><td>{r.purgeAt ? left(r.purgeAt) : 'Không tự xoá'}</td>
                <td><button className="btn" disabled={act.busy} onClick={() => act.run(async () => { setMsg(''); setData(await api<TrashView>(`/trash/${r.id}/restore`, {})); setMsg(`Đã khôi phục ${r.orderId}.`); })}>Khôi phục</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <div className="note">Quá 7 ngày máy xoá hẳn tệp nhạc, video, ảnh và lời, không lấy lại được. Dòng thu tiền vẫn giữ cho kế toán.</div>
      </Card>
    </>
  );
}
