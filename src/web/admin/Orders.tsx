import {useState} from 'react';
import {type GiftId, GIFTS, KIND, type Me, type OrderDetail, type OrderList, type OrderListRow} from '../../shared/admin';
import {type Pick, Preview, Remove, Song} from './Trash';
import {ago, api, B, can, Card, Empty, Err, go, KV, Loading, useAction, useLoad, vnd, when} from './ui';

const PRODUCTS = [['song', 'Cơ bản'], ['download', 'Tải chất lượng cao'], ['acoustic', 'Acoustic'], ['karaoke', 'Karaoke'], ['slideshow', 'Video ảnh'], ['sing', 'Video bạn hát']];
const PAY = [['PAID', 'Đã thu'], ['PENDING', 'Chờ cổng'], ['FAILED', 'Thất bại'], ['REVIEW_REQUIRED', 'Cần đối soát'], ['REFUND_PENDING', 'Đang hoàn'], ['REFUNDED', 'Đã hoàn']];

export function Orders({me, query}: {me: Me; query: URLSearchParams}) {
  const {data, error, reload} = useLoad<OrderList>(`/orders?${query}`);
  // Quan tri cao nhat: nhan ra bai, chon nhieu don de xoa
  const full = can(me, 'O11');
  const [sel, setSel] = useState<Map<string, Pick>>(new Map());
  const [see, setSee] = useState<OrderListRow | null>(null);
  const [remove, setRemove] = useState<Pick[] | null>(null);
  const [msg, setMsg] = useState('');
  const pick = (o: OrderListRow): Pick => ({id: o.id, song: o.song!, paid: o.paid});
  const usable = data?.rows.filter(o => o.song && o.state.text !== 'Đã xoá' && o.state.text !== 'Khách đã xoá') ?? [];
  const toggle = (rows: OrderListRow[], on: boolean) => setSel(s => { const n = new Map(s); for (const o of rows) if (on) n.set(o.id, pick(o)); else n.delete(o.id); return n; });
  const set = (k: string, v: string) => {
    const q = new URLSearchParams(query);
    if (v) q.set(k, v);
    else q.delete(k);
    if (k !== 'page') q.delete('page');
    go(`orders?${q}`);
  };
  const q = query.get('q');
  const page = data?.page ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
    {msg && <div className="okmsg" role="status">{msg}</div>}
    <div className="card">
      <div className="filters">
        {q ? <span>Kết quả cho <span className="mono">{q}</span> <button className="link" onClick={() => go('orders')}>Bỏ tìm</button></span> : (
          <>
            <select aria-label="Loại đơn" value={query.get('k') ?? ''} onChange={e => set('k', e.target.value)}><option value="">Video và Music Only</option><option value="video">Video</option><option value="music">Music Only</option></select>
            <select aria-label="Trạng thái" value={query.get('f') ?? 'all'} onChange={e => set('f', e.target.value)}>
              <option value="all">Mọi trạng thái</option><option value="making">Đang xử lý</option><option value="failed">Lỗi</option>{me.role !== 'TC' && <option value="mail">Chưa gửi được email</option>}<option value="undelivered">Đã trả, chưa nhận đủ</option><option value="delivered">Đã giao đủ</option><option value="redo">Cần làm lại</option><option value="cancelled">Đã huỷ</option>
            </select>
            <select aria-label="Gói" value={query.get('p') ?? ''} onChange={e => set('p', e.target.value)}><option value="">Mọi gói</option>{PRODUCTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select aria-label="Thanh toán" value={query.get('pay') ?? ''} onChange={e => set('pay', e.target.value)}><option value="">Thanh toán: tất cả</option>{PAY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            {!!data?.staff.length && <select aria-label="Người phụ trách" value={query.get('a') ?? ''} onChange={e => set('a', e.target.value)}><option value="">Mọi người phụ trách</option><option value="none">Chưa giao ai</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
            {me.role !== 'TC' && <select aria-label="Hạn giao" value={query.get('due') ?? ''} onChange={e => set('due', e.target.value)}><option value="">Mọi hạn</option><option value="late">Quá hạn</option><option value="soon">Sắp tới hạn</option></select>}
            <a className="btn" href={`/api/admin/orders/export?${query}`} download>Xuất CSV</a>
          </>
        )}
        <span style={{marginLeft: 'auto', fontSize: 12.5, color: 'var(--muted)'}}>{data ? `${data.total.toLocaleString('vi-VN')} đơn` : ''}</span>
      </div>
      <Err text={error} />
      {!data ? (error ? <button className="btn" onClick={reload}>Thử lại</button> : <Empty>Đang tải…</Empty>) : !data.rows.length ? <Empty>{me.role === 'VH' ? 'Chưa có đơn nào được giao cho bạn ở mục này.' : me.role === 'CS' ? 'Chỉ thấy đơn gắn với khiếu nại bạn đang phụ trách.' : 'Không có đơn nào.'}</Empty> : (
        <>
          <div className="tw">
            <table className="tbl">
              <thead><tr>{full && <th><input className="pk" type="checkbox" aria-label="Chọn tất cả trong trang" checked={!!usable.length && usable.every(o => sel.has(o.id))} onChange={e => toggle(usable, e.target.checked)} /></th>}<th>{full ? 'Bài hát' : 'Mã đơn'}</th><th>Tạo lúc</th><th>Khách</th><th>Loại</th><th>Trạng thái</th><th className="num">Đã trả</th><th>Phụ trách</th>{me.role !== 'TC' && <th>Hạn giao</th>}</tr></thead>
              <tbody>
                {data.rows.map(o => (
                  <tr key={o.id} className="click" onClick={() => go(`orders/${o.id}`)}>
                    {full && <td onClick={e => e.stopPropagation()}>{usable.includes(o) && <input className="pk" type="checkbox" aria-label={`Chọn ${o.id}`} checked={sel.has(o.id)} onChange={e => toggle([o], e.target.checked)} />}</td>}
                    <td>{o.song && usable.includes(o) && <button type="button" className="see1" title="Nghe và xem bài" onClick={e => { e.stopPropagation(); setSee(o); }}><Song id={o.id} song={o.song} /></button>}<a className="link mono" href={`#orders/${o.id}`} onClick={e => e.stopPropagation()}>{o.id}</a></td><td>{when(o.createdAt)}</td><td className="masked">{o.customer}</td><td><B b={KIND[o.kind]} />{!!o.products.length && <div className="note" style={{margin: '2px 0 0'}}>{o.products.join(', ')}</div>}</td>
                    <td><B b={o.state} />{o.mail && <div className="note" style={{margin: '4px 0 0', minWidth: 170}}>Email lỗi: {o.mail}</div>}</td><td className="num">{o.paid ? vnd(o.paid) : '—'}</td><td>{o.assignee ?? '—'}</td>{me.role !== 'TC' && <td><Due at={o.dueAt} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager"><span>Trang {page + 1} / {pages}</span><div className="row"><button className="btn" disabled={!page} onClick={() => set('page', String(page - 1))}>‹ Trước</button><button className="btn" disabled={page + 1 >= pages} onClick={() => set('page', String(page + 1))}>Sau ›</button></div></div>
          {full && !sel.size && <div className="note">Bấm vào bài để nghe và xem trước khi xoá. Tick các đơn muốn xoá.</div>}
        </>
      )}
      {!!sel.size && <div className="pickbar"><b>Đã chọn {sel.size} đơn</b><button className="btn bad" disabled={sel.size > 50} onClick={() => { setMsg(''); setRemove([...sel.values()]); }}>Xoá</button><button className="btn" onClick={() => setSel(new Map())}>Bỏ chọn</button>{sel.size > 50 && <span>Mỗi lần xoá tối đa 50 đơn.</span>}</div>}
    </div>
    {see && <Preview o={{...pick(see), createdAt: see.createdAt}} onClose={() => setSee(null)} onDelete={() => { setMsg(''); setRemove([pick(see)]); setSee(null); }} />}
    {remove && <Remove list={remove} onClose={() => setRemove(null)} onDone={m => { setMsg(m); setRemove(null); setSel(new Map()); void reload(); window.scrollTo(0, 0); }} />}
    </>
  );
}

const Due = ({at}: {at: number | null}) => (at ? <span className={`due ${at < Date.now() ? 'late' : at - Date.now() < 10 * 60_000 ? 'soon' : ''}`}>{at < Date.now() ? `quá ${ago(at)}` : `còn ${Math.ceil((at - Date.now()) / 60_000)} phút`}</span> : <>—</>);

/** Lua chon cua khach hien san; ten va cau chuyen chi mo khi bam, nhat ky ghi lai. */
function Wish({o}: {o: OrderDetail}) {
  const [rows, setRows] = useState<[string, string][] | null>(null);
  const act = useAction();
  return (
    <Card title="Yêu cầu của khách">
      <div style={{marginTop: 8}}><KV rows={[...o.wish, ...(rows ? rows.map(([k, v]) => [k, <span key={k} className="pre">{v}</span>] as [string, React.ReactNode]) : [['Tên và câu chuyện', <span key="x" className="masked">Nội dung riêng của khách</span>] as [string, React.ReactNode]])]} /></div>
      {rows && !rows.length && <div className="note">Khách không ghi gì thêm.</div>}
      {o.can.reveal && !rows && <div className="row" style={{marginTop: 8}}><button className="btn" disabled={act.busy} onClick={() => act.run(async () => setRows((await api<{rows: [string, string][]}>(`/orders/${o.id}/reveal`, {})).rows))}>Hiện</button><span className="note" style={{margin: 0}}>Nhật ký ghi lại ai đã xem.</span></div>}
      <Err text={act.error} />
    </Card>
  );
}

type Post = (path: string, body: unknown, done: string) => Promise<boolean>;
/** Chon goi, ghi ly do roi tang. */
function GiftPack({o, busy, post, onClose}: {o: OrderDetail; busy: boolean; post: Post; onClose: () => void}) {
  const [pick, setPick] = useState<GiftId[]>([]);
  const [why, setWhy] = useState('');
  const [mail, setMail] = useState(o.giftMail);
  const names = pick.map(id => GIFTS[id].label).join(', ');
  const ready = !!pick.length && why.trim().length >= 5;
  return (
    <div className="callout" style={{marginTop: 10}}>
      <b>Tặng gói nào?</b> Khách không phải trả tiền, dùng được ngay.
      <div style={{marginTop: 10}}>
        {o.giftable!.map(g => (
          <label key={g.id} className={g.no ? 'gift-opt dis' : 'gift-opt'}>
            <input type="checkbox" disabled={!!g.no || busy} checked={pick.includes(g.id)} onChange={e => setPick(l => (e.target.checked ? [...l, g.id] : l.filter(x => x !== g.id)))} />
            <span>{GIFTS[g.id].label}<small>{g.no ?? GIFTS[g.id].note}</small></span><span className="p">{vnd(g.vnd)}</span>
          </label>
        ))}
      </div>
      <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 10}}><input aria-label="Lý do tặng" placeholder="Lý do (không ghi thông tin khách)" maxLength={200} value={why} onChange={e => setWhy(e.target.value)} /></div>
      {o.giftMail ? <label className="row" style={{marginTop: 10}}><input type="checkbox" checked={mail} onChange={e => setMail(e.target.checked)} /> Gửi email báo cho khách</label> : <div className="note">Không gửi được email báo cho đơn này.</div>}
      <div className="row" style={{marginTop: 12}}>
        <button className="btn pri" disabled={busy || !ready} onClick={() => post('gift-pack', {products: pick, reason: why, mail}, `Đã tặng: ${names}.${mail ? ' Đang gửi email báo khách.' : ''}`).then(ok => ok && onClose())}>Tặng</button>
        <button className="btn" onClick={onClose}>Thôi</button>
        <span className="note" style={{margin: 0}}>{!pick.length ? 'Chọn ít nhất một gói và ghi lý do.' : !ready ? 'Ghi lý do, ít nhất 5 ký tự.' : `Tặng: ${names}`}</span>
      </div>
      <div className="note">Tặng rồi không thu lại được. Nhật ký ghi ai tặng, gói gì, lý do gì.</div>
    </div>
  );
}

function Handle({o, busy, post}: {o: OrderDetail; busy: boolean; post: Post}) {
  const [ask, setAsk] = useState<'gift' | 'pack' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const c = o.can;
  if (!c.rerun && !c.gift && !o.giftable && !c.cancel && !c.redoDone && !o.redo && !o.cancelled) return null;
  const paid = o.payments.some(p => p.refundable > 0);
  return (
    <Card title="Xử lý">
      {o.cancelled && <div className="callout" style={{marginTop: 8}}>Đã huỷ lúc {when(o.cancelled.at)}. Lý do: {o.cancelled.reason}</div>}
      {o.redo && <div className="callout warn" style={{marginTop: 8}}>Cần làm lại từ {when(o.redo.at)}. {o.redo.note}</div>}
      <div className="row" style={{marginTop: 8}}>
        {c.rerun && <button className="btn pri" disabled={busy} title="Chạy lại đúng bước bị hỏng, khoảng $0.08" onClick={() => post('rerun', {}, 'Đã chạy lại. Tải lại trang sau vài phút để xem kết quả.')}>Chạy lại</button>}
        {c.redoDone && <button className="btn" disabled={busy} onClick={() => post('redo-done', {}, 'Đã bỏ khỏi hàng chờ làm lại.')}>Đã làm lại xong</button>}
        {c.gift && <button className="btn" disabled={busy} onClick={() => setAsk('gift')}>Tạo lại miễn phí</button>}
        {o.giftable?.some(g => !g.no) && <button className="btn" disabled={busy} onClick={() => setAsk('pack')}>Tặng gói</button>}
        {c.cancel && <button className="btn bad" disabled={busy} onClick={() => setAsk('cancel')}>Huỷ đơn</button>}
      </div>
      {ask === 'gift' && c.gift && <div className="callout" style={{marginTop: 10}}>Khách có thêm một lượt tạo lại và nhận email kèm nút tạo lại.<div className="row" style={{marginTop: 8}}><button className="btn pri" disabled={busy} onClick={() => post('gift', {}, 'Đã tặng khách một lượt tạo lại.').then(() => setAsk(null))}>Tặng</button><button className="btn" onClick={() => setAsk(null)}>Thôi</button></div></div>}
      {ask === 'pack' && o.giftable && <GiftPack o={o} busy={busy} post={post} onClose={() => setAsk(null)} />}
      {ask === 'cancel' && c.cancel && (
        <div className="callout bad" style={{marginTop: 10}}>
          {paid ? 'Khách đã trả tiền: huỷ xong máy lập đề nghị hoàn cho Tài chính duyệt.' : 'Khách sẽ thấy đơn đã được huỷ.'} Không mở lại đơn đã huỷ được.
          <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 8}}><input aria-label="Lý do huỷ" placeholder="Lý do (không ghi thông tin khách)" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div className="row" style={{marginTop: 8}}><button className="btn bad" disabled={busy || reason.trim().length < 5} onClick={() => post('cancel', {reason}, 'Đã huỷ đơn.').then(() => setAsk(null))}>Huỷ đơn</button><button className="btn" onClick={() => setAsk(null)}>Thôi</button></div>
        </div>
      )}
    </Card>
  );
}

export function Order({me, id}: {me: Me; id: string}) {
  const {data: o, error, reload, setData} = useLoad<OrderDetail>(`/orders/${encodeURIComponent(id)}`);
  const act = useAction();
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [remove, setRemove] = useState(false);
  const back = <a className="back" href="#orders">‹ Danh sách đơn</a>;
  if (!o) return <>{back}<Loading error={error} reload={reload} /></>;
  const post = (path: string, body: unknown, done: string) => act.run(async () => {
    setMsg('');
    setData(await api<OrderDetail>(`/orders/${o.id}/${path}`, body));
    setMsg(done);
  });
  return (
    <>
      <div className="row" style={{justifyContent: 'space-between'}}>
        {back}
        <div className="row">
          {o.can.resend && !o.mailIssue && <button className="btn" disabled={act.busy} onClick={() => post('resend', {}, 'Đã xếp gửi lại email giao. Kết quả ở mục Email giao bài.')}>Gửi lại email giao</button>}
          {o.can.trash && <button className="btn bad" disabled={act.busy} onClick={() => { setMsg(''); setRemove(true); }}>Xoá nội dung</button>}
        </div>
      </div>
      {remove && o.song && <Remove list={[{id: o.id, song: o.song, paid: o.paid}]} onClose={() => setRemove(false)} onDone={m => { setMsg(m); setRemove(false); void reload(); }} />}
      <Err text={act.error} />
      {msg && <div className="okmsg" role="status">{msg}</div>}
      <div className="card">
        {o.song && o.can.trash && <div style={{marginBottom: 10}}><Song id={o.id} song={o.song} /></div>}
        <h2><span className="mono" style={{fontSize: 16}}>{o.id}</span> <B b={KIND[o.kind]} /> <B b={o.deliver} /></h2>
        <div className="states">{o.states.map(s => <div className="state" key={s.label}>{s.label}<b style={s.tone === 'none' ? undefined : {color: `var(--${s.tone})`}}>{s.value}</b></div>)}{o.dueAt && <div className="state">Hạn giao<b><Due at={o.dueAt} /></b></div>}</div>
        <div className="note">Bốn trạng thái độc lập. Khoản thu chỉ đổi khi VNPAY xác nhận.</div>
      </div>
      <div className="detail">
        <div className="col">
          {me.role !== 'TC' && <Wish o={o} />}
          {me.role !== 'TC' && (
            <Card title="Phiên bản và quyền" src="Mỗi hàng là một phiên bản. Nguồn: orders.takes, acoustic, entitlements.">
              {!o.versions.length ? <Empty>Chưa có bản nào.</Empty> : (
                <div className="tw"><table className="tbl files">
                  <thead><tr><th>Phiên bản</th><th>Bài đầy đủ</th><th>Tải chất lượng cao</th><th>Karaoke</th></tr></thead>
                  <tbody>{o.versions.map(v => <tr key={v.name}><td>{v.name} {v.sent && <span className="b info">đang gửi đi</span>}</td>{v.cells.map((c, i) => <td key={i}><B b={c} /></td>)}</tr>)}</tbody>
                </table></div>
              )}
              <div className="note">Lượt tạo lại: đã dùng {o.regensUsed}/{o.regensMax}. Khách chưa dùng lượt không phải giao thiếu.</div>
            </Card>
          )}
          <Card title="Dòng thời gian" src="Hệ thống · đối tác · nhân viên. Giờ Việt Nam.">
            <ul className="tl">{o.timeline.map((t, i) => <li key={i}><span className="tm">{when(t.at)}</span><span className={`dot ${t.kind}`} /><span>{t.text} <div className="who">{t.who}</div></span></li>)}</ul>
          </Card>
        </div>
        <div className="col">
          <Handle o={o} busy={act.busy} post={post} />
          {o.mailIssue && (
            <Card title={<>Email giao bài <B b={o.mailIssue.state} /></>}>
              <div style={{marginTop: 8}}><KV rows={[['Lý do', o.mailIssue.why], ['Lỗi do', o.mailIssue.fault], ['Đã thử', o.mailIssue.tried], ['Hộp thư gửi lúc này', <B key="b" b={o.mailIssue.box} />]]} /></div>
              {o.can.resend && <><div className="row" style={{marginTop: 12}}><button className="btn pri" disabled={act.busy} onClick={() => post('resend', {}, 'Đã thử gửi lại. Thẻ Email giao bài còn hiện nghĩa là vẫn chưa tới khách.')}>Gửi lại email giao</button></div><div className="note">Mỗi đơn gửi lại cách nhau ít nhất 10 phút.</div></>}
            </Card>
          )}
          <Card title="Tổng quan"><div style={{marginTop: 8}}><KV rows={o.facts} /></div></Card>
          {o.cost && <Card title="Chi phí tạo đơn này"><div style={{marginTop: 8}}><KV rows={[['Nhạc', `$${o.cost.music.toFixed(2)}`], ...(o.cost.video ? [['Video bạn hát', `$${o.cost.video.toFixed(2)}`] as [string, string]] : [])]} /></div><div className="note">Chưa gồm tiền viết lời.</div></Card>}
          {o.can.assign && (
            <Card title="Phân công">
              <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 8}}>
                <select aria-label="Nhân viên vận hành" value={who} onChange={e => setWho(e.target.value)}><option value="">Chọn nhân viên vận hành</option>{o.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
                <input aria-label="Ghi chú" placeholder="Việc cần làm (không ghi thông tin khách)" maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
              </div>
              <div className="row" style={{marginTop: 10}}><button className="btn pri" disabled={!who || act.busy} onClick={() => post('assign', {staffId: who, note}, 'Đã phân công.')}>Giao việc</button>{!o.staff.length && <span className="note" style={{margin: 0}}>Chưa có nhân viên vận hành nào đang hoạt động.</span>}</div>
            </Card>
          )}
          <Card title="Thanh toán">
            {!o.payments.length ? <Empty>Chưa có giao dịch.</Empty> : (
              <div className="tw"><table className="tbl">
                <thead><tr><th>Mã GD</th><th>Lúc</th><th className="num">Số tiền</th><th>Trạng thái</th></tr></thead>
                <tbody>{o.payments.map(p => <tr key={p.ref}><td className="mono">{can(me, 'F02') ? <a className="link mono" href={`#pay?q=${p.ref}`}>{p.ref}</a> : p.ref}</td><td>{when(p.createdAt)}</td><td className="num">{vnd(p.amount)}</td><td><B b={p.status} /></td></tr>)}</tbody>
              </table></div>
            )}
          </Card>
          <Card title="Hỗ trợ liên quan">
            {!o.claims.length ? <Empty>Không có khiếu nại.</Empty> : <div className="tasks">{o.claims.map(k => <div className="task" key={k.id}><span className="b warn">KN</span><span><a className="link mono" href={`#claims/${k.id}`}>{k.id}</a><div className="s">{k.issue}</div></span><B b={k.status} /><span /></div>)}</div>}
            <div className="note">Mở được liên kết không có nghĩa là xem được nội dung bên kia.</div>
          </Card>
        </div>
      </div>
    </>
  );
}
