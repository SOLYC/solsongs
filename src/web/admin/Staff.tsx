import {useState} from 'react';
import {APPROVAL_LABEL, type ApprovalKind, type ApprovalView, type AlertRow, type AuditView, delegable, type Perm, PERMS, type Role, ROLES, scopeOf, type StaffRow} from '../../shared/admin';
import {number, type Section, SECTIONS} from './nav';
import {api, B, Card, day, Empty, Err, fromLocal, go, KV, Loading, Seg, reveal, useAction, useLoad, vnd, when} from './ui';

const STATUS: Record<StaffRow['status'], {tone: 'ok' | 'warn' | 'none'; text: string}> = {active: {tone: 'ok', text: 'Hoạt động'}, invited: {tone: 'warn', text: 'Chờ kích hoạt'}, locked: {tone: 'none', text: 'Đã khoá'}};
const ROLE_LIST = Object.entries(ROLES) as [Role, (typeof ROLES)[Role]][];
const DAY = 86400_000;

function Propose({target, kinds, onDone, onCancel}: {target?: StaffRow; kinds: ApprovalKind[]; onDone: () => void; onCancel: () => void}) {
  const [kind, setKind] = useState(kinds[0]);
  const [f, setF] = useState({email: '', name: '', role: '' as Role | '', perm: '' as Perm | '', limit: '', until: '', reason: ''});
  const act = useAction();
  const refund = f.perm === 'F06' || f.perm === 'F07';
  return (
    <div ref={reveal}>
    <Card title={target ? `Đề nghị cho ${target.name}` : 'Mời nhân viên'} src="Quản trị lập, Điều hành có ủy quyền duyệt. Chưa có hiệu lực cho tới khi được duyệt.">
      <div className="form">
        {kinds.length > 1 && <><label htmlFor="p-k">Loại</label><select id="p-k" value={kind} onChange={e => setKind(e.target.value as ApprovalKind)}>{kinds.map(k => <option key={k} value={k}>{APPROVAL_LABEL[k]}</option>)}</select></>}
        {kind === 'invite' && <><label htmlFor="p-e">Email công việc</label><input id="p-e" type="email" value={f.email} onChange={e => setF({...f, email: e.target.value})} /><label htmlFor="p-n">Tên</label><input id="p-n" value={f.name} onChange={e => setF({...f, name: e.target.value})} /></>}
        {(kind === 'invite' || kind === 'role') && <><label htmlFor="p-r">Vai trò</label><select id="p-r" value={f.role} onChange={e => setF({...f, role: e.target.value as Role})}><option value="">Chọn vai trò</option>{ROLE_LIST.filter(([r]) => r !== target?.role).map(([r, v]) => <option key={r} value={r}>{r} · {v.label}</option>)}</select></>}
        {kind === 'delegate' && target && (
          <>
            <label htmlFor="p-p">Ủy quyền</label><select id="p-p" value={f.perm} onChange={e => setF({...f, perm: e.target.value as Perm})}><option value="">Chọn quyền</option>{delegable(target.role).map(p => <option key={p} value={p}>{PERMS[p].label}</option>)}</select>
            {refund && <><label htmlFor="p-l">Trần mỗi khoản (₫)</label><input id="p-l" inputMode="numeric" value={f.limit} onChange={e => setF({...f, limit: e.target.value.replace(/\D/g, '')})} /></>}
            <label htmlFor="p-u">Hết hạn cuối ngày</label><input id="p-u" type="date" value={f.until} onChange={e => setF({...f, until: e.target.value})} />
          </>
        )}
        <label htmlFor="p-w">Lý do</label><textarea id="p-w" value={f.reason} onChange={e => setF({...f, reason: e.target.value})} />
      </div>
      <Err text={act.error} />
      <div className="row" style={{marginTop: 10}}>
        <button className="btn pri" disabled={act.busy} onClick={() => act.run(async () => {
          await api('/approvals', {kind, target: target?.email ?? f.email, name: f.name, role: f.role, perm: f.perm, limitVnd: Number(f.limit), expiresAt: f.until ? fromLocal(`${f.until}T23:59`) : 0, reason: f.reason});
          onDone();
        })}>Gửi duyệt</button>
        <button className="btn" onClick={onCancel}>Huỷ</button>
      </div>
    </Card>
    </div>
  );
}

function Revoke({s, onDone, onCancel}: {s: StaffRow; onDone: () => void; onCancel: () => void}) {
  const [what, setWhat] = useState('sessions');
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <div ref={reveal}>
    <Card title={`Thu hồi · ${s.name}`} src="Có hiệu lực ngay, không chờ duyệt. Mở lại thì phải có người duyệt.">
      <div className="form">
        <label htmlFor="v-w">Việc</label>
        <select id="v-w" value={what} onChange={e => setWhat(e.target.value)}>
          <option value="sessions">Đóng mọi phiên đăng nhập ({s.sessions})</option>
          {s.delegations.map(d => <option key={d.id} value={d.id}>Thu ủy quyền: {PERMS[d.perm].label}</option>)}
          <option value="lock">Khoá tài khoản, trả việc đang giữ về hàng chờ</option>
        </select>
        <label htmlFor="v-r">Lý do</label><textarea id="v-r" value={reason} onChange={e => setReason(e.target.value)} />
      </div>
      <Err text={act.error} />
      <div className="row" style={{marginTop: 10}}>
        <button className="btn bad" disabled={act.busy} onClick={() => act.run(async () => {
          await api(`/staff/${s.id}`, what === 'sessions' || what === 'lock' ? {action: what, reason} : {action: 'delegation', delegationId: what, reason});
          onDone();
        })}>Thu hồi ngay</button>
        <button className="btn" onClick={onCancel}>Huỷ</button>
      </div>
    </Card>
    </div>
  );
}

export function Staff() {
  const {data, error, reload} = useLoad<StaffRow[]>('/staff');
  const [tab, setTab] = useState<StaffRow['status']>('active');
  const [form, setForm] = useState<{type: 'invite'} | {type: 'propose' | 'revoke'; s: StaffRow} | null>(null);
  const [msg, setMsg] = useState('');
  if (!data) return <Loading error={error} reload={reload} />;
  const count = (s: StaffRow['status']) => data.filter(x => x.status === s).length;
  const rows = data.filter(x => x.status === tab);
  const done = (text: string) => () => {
    setForm(null);
    setMsg(text);
    void reload();
  };
  const kinds = (s: StaffRow): ApprovalKind[] => s.status === 'locked' ? ['unlock'] : ['role', ...(delegable(s.role).length ? ['delegate' as const] : []), ...(s.mfa ? ['reset_mfa' as const] : [])];
  return (
    <>
      {msg && <div className="okmsg" role="status">{msg} <button className="link" onClick={() => go('approvals')}>Xem đề nghị</button></div>}
      <div className="card">
        <div className="filters">
          <Seg value={tab} onPick={setTab} items={[['active', `Hoạt động (${count('active')})`], ['invited', `Chưa kích hoạt (${count('invited')})`], ['locked', `Đã khoá (${count('locked')})`]]} />
          <button className="btn pri" style={{marginLeft: 'auto'}} onClick={() => setForm({type: 'invite'})}>+ Mời nhân viên</button>
        </div>
        {!rows.length ? <Empty>Không có ai ở mục này.</Empty> : (
          <div className="tw"><table className="tbl">
            <thead><tr><th>Nhân viên</th><th>Vai trò chính</th><th>Phòng</th><th>Ủy quyền thêm</th><th>Mã ứng dụng</th><th>Lần cuối</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>{rows.map(s => (
              <tr key={s.id}>
                <td>{s.name}<div className="note" style={{margin: 0}}>{s.email}</div></td><td>{s.role} · {ROLES[s.role].label}</td><td>{ROLES[s.role].dept}</td>
                <td>{s.delegations.length ? s.delegations.map(d => <div key={d.id}>{PERMS[d.perm].label}{d.limitVnd ? ` ≤ ${vnd(d.limitVnd)}` : ''} · đến {day(d.expiresAt)} {d.expiresAt < Date.now() + 14 * DAY && <span className="b warn">sắp hết</span>}</div>) : '—'}</td>
                <td><B b={s.mfa ? {tone: 'ok', text: 'bật'} : {tone: 'none', text: 'chưa'}} /></td><td>{when(s.lastLoginAt)}</td><td><B b={STATUS[s.status]} /></td>
                <td>{s.self ? <span className="masked">bạn</span> : <div className="row" style={{flexWrap: 'nowrap'}}><button className="btn" onClick={() => setForm({type: 'propose', s})}>Đề nghị</button>{s.status !== 'locked' && <button className="btn bad" onClick={() => setForm({type: 'revoke', s})}>Thu hồi</button>}</div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {form?.type === 'invite' && <Propose kinds={['invite']} onDone={done('Đã gửi đề nghị mời.')} onCancel={() => setForm(null)} />}
      {form?.type === 'propose' && <Propose key={form.s.id} target={form.s} kinds={kinds(form.s)} onDone={done('Đã gửi đề nghị.')} onCancel={() => setForm(null)} />}
      {form?.type === 'revoke' && <Revoke key={form.s.id} s={form.s} onDone={done('Đã thu hồi.')} onCancel={() => setForm(null)} />}
    </>
  );
}

const DECIDED: Record<string, {tone: 'warn' | 'ok' | 'none'; text: string}> = {pending: {tone: 'warn', text: 'Chờ duyệt'}, applying: {tone: 'warn', text: 'Đang áp dụng'}, approved: {tone: 'ok', text: 'Đã duyệt'}, rejected: {tone: 'none', text: 'Từ chối'}};

function Approval({a, onChange}: {a: ApprovalView; onChange: () => void}) {
  const [reason, setReason] = useState('');
  const act = useAction();
  const decide = (decision: string) => act.run(async () => {
    await api(`/approvals/${a.id}/decide`, {decision, reason});
    onChange();
  });
  return (
    <Card title={APPROVAL_LABEL[a.kind]} extra={<B b={DECIDED[a.status] ?? {tone: 'none', text: a.status}} />}>
      <div style={{marginTop: 8}}><KV rows={[['Đối tượng', a.target], ...a.lines, ['Lý do', a.reason], ['Người lập', `${a.createdBy} · ${when(a.createdAt)}`], ...(a.decidedBy ? [['Người quyết định', a.decidedBy] as [string, string]] : [])]} /></div>
      {a.canDecide && (
        <>
          <div className="form" style={{gridTemplateColumns: '1fr', marginTop: 10}}><textarea aria-label="Lý do" placeholder="Lý do (bắt buộc khi từ chối)" value={reason} onChange={e => setReason(e.target.value)} /></div>
          <div className="row" style={{marginTop: 8}}><button className="btn ok" disabled={act.busy} onClick={() => decide('approve')}>Duyệt</button><button className="btn bad" disabled={act.busy} onClick={() => decide('reject')}>Từ chối</button></div>
        </>
      )}
      <Err text={act.error} />
    </Card>
  );
}
export function Approvals() {
  const {data, error, reload} = useLoad<ApprovalView[]>('/approvals');
  if (!data) return <Loading error={error} reload={reload} />;
  return data.length ? <div className="grid" style={{gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,420px),1fr))'}}>{data.map(a => <Approval key={a.id} a={a} onChange={reload} />)}</div> : <div className="card"><Empty>Chưa có đề nghị nào.</Empty></div>;
}

const AUDIT_F: [string, string][] = [['', 'Mọi việc'], ['login', 'Đăng nhập'], ['views', 'Xem thông tin khách'], ['change', 'Thay đổi dữ liệu'], ['deny', 'Bị từ chối']];
export function Audit({query}: {query: URLSearchParams}) {
  const f = query.get('f') ?? '';
  const who = query.get('s') ?? '';
  const [before, setBefore] = useState<number | null>(null);
  const {data, error, reload} = useLoad<AuditView>(`/audit?f=${encodeURIComponent(f)}&s=${encodeURIComponent(who)}${before ? `&before=${before}` : ''}`);
  if (!data) return <Loading error={error} reload={reload} />;
  const {rows} = data;
  const pick = (ff: string, ss: string) => {
    setBefore(null);
    go(`audit?${new URLSearchParams({...(ff ? {f: ff} : {}), ...(ss ? {s: ss} : {})})}`);
  };
  return (
    <div className="card">
      <div className="src">Không ai sửa hoặc xoá được nhật ký từ Admin. Ghi cả lượt bị từ chối. Không lưu nội dung khách, dữ liệu thẻ hay prompt.</div>
      <div className="filters">
        <select aria-label="Loại việc" value={f} onChange={e => pick(e.target.value, who)}>{AUDIT_F.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label="Nhân viên" value={who} onChange={e => pick(f, e.target.value)}><option value="">Mọi nhân viên</option>{data.staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      </div>
      {!rows.length ? <Empty>Không có dòng nào.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Lúc</th><th>Người</th><th>Quyền</th><th>Hành động</th><th>Đối tượng</th><th>Trước → sau</th><th>Kết quả</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><td>{when(r.at)}</td><td>{r.who}{r.role ? ` (${r.role})` : ''}</td><td className="mono">{r.perm}</td><td>{r.action}{r.ok && r.reason ? <div className="note" style={{margin: 0}}>{r.reason}</div> : null}</td><td className="mono">{r.target ?? '—'}</td><td>{r.from !== null ? `${r.from} → ${r.to ?? ''}` : (r.to ?? '—')}</td><td><B b={r.ok ? {tone: 'ok', text: 'Cho phép'} : {tone: 'bad', text: `Từ chối${r.reason ? ` · ${r.reason}` : ''}`}} /></td></tr>)}</tbody>
        </table></div>
      )}
      <div className="pager">{before ? <button className="btn" onClick={() => setBefore(null)}>Mới nhất</button> : <span />}{rows.length === 50 && <button className="btn" onClick={() => setBefore(rows[rows.length - 1].at)}>Cũ hơn ›</button>}</div>
    </div>
  );
}

export function Alerts() {
  const {data, error, reload, setData} = useLoad<AlertRow[]>('/alerts');
  const act = useAction();
  if (!data) return <Loading error={error} reload={reload} />;
  const post = (id: string, how: 'lock' | 'seen') => act.run(async () => setData(await api<AlertRow[]>(`/alerts/${id}`, {how})));
  return (
    <Card title="Cảnh báo bất thường">
      <Err text={act.error} />
      {!data.length ? <Empty>Chưa có cảnh báo nào.</Empty> : (
        <div className="tw"><table className="tbl">
          <thead><tr><th>Lúc</th><th>Cảnh báo</th><th>Ai</th><th /></tr></thead>
          <tbody>{data.map(r => <tr key={r.id}><td>{when(r.at)}</td><td>{r.what}</td><td>{r.who}</td><td>{r.seen ?? <div className="row">{r.canLock && <button className="btn bad" disabled={act.busy} title={`Đăng xuất ${r.who} khỏi mọi máy`} onClick={() => post(r.id, 'lock')}>Khoá phiên</button>}<button className="btn" disabled={act.busy} onClick={() => post(r.id, 'seen')}>Đã xem</button></div>}</td></tr>)}</tbody>
        </table></div>
      )}
      <div className="note">Báo khi đăng nhập từ nước lạ, mở thông tin từ 10 khách trong 10 phút, hoặc nhập sai mã từ 5 lần trong 10 phút. Khoá phiên là đăng xuất người đó khỏi mọi máy, họ vẫn đăng nhập lại được. Báo thêm vào nhóm Telegram.</div>
    </Card>
  );
}

/** Vai tro nao mo duoc muc nao. Doc thang tu bang quyen dang chay, khong ghi tay. */
export function Matrix() {
  const opens = (role: Role, s: Section) => s.leaves.some(l => l.any.some(p => scopeOf(role, p)));
  return (
    <>
      <Card title="Vai trò nào thấy mục nào">
        <div className="tw"><table className="tbl mtx">
          <thead><tr><th>Vai trò</th>{SECTIONS.map(s => <th key={s.key} title={s.label}>{number(s)}</th>)}</tr></thead>
          <tbody>{ROLE_LIST.map(([k, r]) => <tr key={k}><td>{r.label}</td>{SECTIONS.map(s => <td key={s.key} aria-label={opens(k, s) ? 'có' : 'không'}>{opens(k, s) ? '●' : <span className="masked">·</span>}</td>)}</tr>)}</tbody>
        </table></div>
        <div className="note">{SECTIONS.map(s => `${number(s)} ${s.label}`).join(' · ')}</div>
      </Card>
      <Card title="Từng quyền">
        <div className="tw"><table className="tbl">
          <thead><tr><th>Mã</th><th>Quyền</th><th>Vai trò có quyền</th></tr></thead>
          <tbody>{(Object.keys(PERMS) as Perm[]).map(p => <tr key={p}><td className="mono">{p}</td><td>{PERMS[p].label}</td><td>{ROLE_LIST.filter(([k]) => scopeOf(k, p)).map(([k, r]) => `${r.label}${scopeOf(k, p) === 'H' ? ' (việc được giao)' : scopeOf(k, p) === 'U' ? ' (khi có ủy quyền)' : ''}`).join(', ')}</td></tr>)}</tbody>
        </table></div>
      </Card>
    </>
  );
}
