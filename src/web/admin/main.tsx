import {StrictMode, useCallback, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {type Me, type Perm, type Role, ROLES} from '../../shared/admin';
import './admin.css';
import {Claim, Claims} from './Claims';
import {Home} from './Home';
import {Login} from './Login';
import {Order, Orders} from './Orders';
import {Pay} from './Pay';
import {Privacy, Reports} from './Rights';
import {Approvals, Audit, Staff} from './Staff';
import {System} from './System';
import {readBoard, type SystemView} from '../../shared/health';
import {api, can, Err, go, Logo, Seg, useLoad} from './ui';

const NAV: {key: string; label: string; any: Perm[]}[] = [
  {key: 'home', label: 'Trang chủ', any: ['R01']},
  {key: 'orders', label: 'Đơn hàng', any: ['O02']},
  {key: 'pay', label: 'VNPAY & hoàn tiền', any: ['F02']},
  {key: 'claims', label: 'Khiếu nại', any: ['C01', 'C05']},
  {key: 'reports', label: 'Báo cáo bài hát', any: ['C08']},
  {key: 'privacy', label: 'Dữ liệu cá nhân', any: ['C06']},
  {key: 'system', label: 'Tình trạng hệ thống', any: ['R02']},
  {key: 'staff', label: 'Nhân sự', any: ['A01']},
  {key: 'approvals', label: 'Duyệt quyền', any: ['A02', 'A03']},
  {key: 'audit', label: 'Nhật ký', any: ['A05']},
];
/** #orders/abc?f=x -> man, ma, bo loc */
function route() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  const [screen, id = ''] = path.split('/');
  return {screen: screen || 'home', id: decodeURIComponent(id), query: new URLSearchParams(query)};
}

function Shell({me, onLogout}: {me: Me; onLogout: () => void}) {
  const [r, setR] = useState(route);
  const [days, setDays] = useState<'1' | '7' | '30'>('7');
  const [q, setQ] = useState('');
  useEffect(() => {
    const on = () => {
      setR(route());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const sys = useLoad<SystemView>(can(me, 'R02') ? '/system' : null);
  useEffect(() => {
    const t = setInterval(() => void sys.reload(), 60_000);
    return () => clearInterval(t);
  }, [sys.reload]);
  const health = sys.data?.board && readBoard(sys.data.board);
  const mark = !health ? null : health.lost ? <span className="n" aria-label="không có tín hiệu">?</span> : health.bad.length ? <span className="n r" aria-label={`${health.bad.length} lỗi`}>{health.bad.length}</span> : null;
  const nav = NAV.filter(n => n.any.some(p => can(me, p)));
  const cur = nav.find(n => n.key === r.screen);
  const searchable = can(me, 'O02') || can(me, 'C01');
  const find = () => {
    const v = q.trim();
    if (!v) return;
    if (/^KN-/i.test(v)) go(`claims/${v.toUpperCase()}`);
    else if (/^HT-/i.test(v)) go(`pay/${v.toUpperCase()}`);
    else go(`orders?q=${encodeURIComponent(v)}`);
    setQ('');
  };
  return (
    <div className="shell">
      <aside className="side">
        <Logo />
        <nav className="nav">{nav.map(n => <a key={n.key} href={`#${n.key}`} className={n.key === cur?.key ? 'on' : ''} aria-current={n.key === cur?.key ? 'page' : undefined}>{n.label}{n.key === 'system' && mark}</a>)}</nav>
        <div className="me"><b>{me.name}</b><span>{ROLES[me.role].label} · {ROLES[me.role].dept}</span>
          {me.canSwitchRole && (
            <label className="tryrole">Bản thử: đổi vai trò
              <select value={me.role} onChange={e => void api('/me/role', {role: e.target.value as Role}).then(() => { location.hash = '#home'; location.reload(); })}>
                {(Object.keys(ROLES) as Role[]).map(k => <option key={k} value={k}>{k} · {ROLES[k].label}</option>)}
              </select>
            </label>
          )}<br /><button onClick={onLogout}>Đăng xuất</button></div>
      </aside>
      <div className="main">
        <header className="top">
          <h1>{cur ? (r.id && cur.key === 'orders' ? 'Chi tiết đơn' : cur.label) : 'Không mở được'}</h1>
          <span className="chip env">Môi trường <b>{me.env}</b>{me.sandbox && ' · VNPAY sandbox'}</span>
          <span className="chip">Phạm vi <b>{ROLES[me.role].scope}</b></span>
          {((r.screen === 'home' && ['AD', 'DH', 'TC', 'KT'].includes(me.role)) || r.screen === 'pay') && <Seg value={days} onPick={setDays} items={[['1', 'Hôm nay'], ['7', '7 ngày'], ['30', '30 ngày']]} />}
          {searchable && <form className="search" onSubmit={e => { e.preventDefault(); find(); }}><input aria-label="Tìm theo mã" placeholder={me.role === 'RT' ? 'Mã khiếu nại…' : 'Mã đơn, mã giao dịch, mã KN…'} value={q} onChange={e => setQ(e.target.value)} /></form>}
        </header>
        <div className="content" key={`${r.screen}/${r.id}`}>
          {!cur ? <Err text="Vai trò của bạn không có mục này." />
            : r.screen === 'home' ? <Home days={days} />
            : r.screen === 'orders' ? (r.id ? <Order me={me} id={r.id} /> : <Orders me={me} query={r.query} />)
            : r.screen === 'pay' ? <Pay me={me} query={r.query} days={days} focus={r.id || undefined} />
            : r.screen === 'claims' ? (r.id ? <Claim me={me} id={r.id} /> : <Claims me={me} query={r.query} />)
            : r.screen === 'reports' ? <Reports />
            : r.screen === 'privacy' ? <Privacy />
            : r.screen === 'system' ? <System me={me} load={sys} tab={r.id} />
            : r.screen === 'staff' ? <Staff />
            : r.screen === 'approvals' ? <Approvals />
            : <Audit query={r.query} />}
        </div>
      </div>
    </div>
  );
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const load = useCallback(() => {
    api<Me>('/me').then(setMe, () => setMe(null));
  }, []);
  useEffect(() => {
    load();
    const out = () => setMe(null);
    window.addEventListener('admin-logout', out);
    return () => window.removeEventListener('admin-logout', out);
  }, [load]);
  const logout = () => {
    void api('/logout', {}).catch(() => undefined).then(() => {
      go('home');
      setMe(null);
    });
  };
  return <div className="admin">{me === undefined ? null : me ? <Shell key={me.id} me={me} onLogout={logout} /> : <Login onDone={load} />}</div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
