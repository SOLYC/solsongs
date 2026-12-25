import {StrictMode, useCallback, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {type Me, type Role, ROLES} from '../../shared/admin';
import './admin.css';
import {Ai} from './Ai';
import {Bills, Recon} from './Bills';
import {BotSettings} from './BotSettings';
import {Budget, Calls} from './Calls';
import {Claim, Claims, Perf} from './Claims';
import {Customer, Customers} from './Customers';
import {Home} from './Home';
import {Login} from './Login';
import {Files, Make, Review} from './Make';
import {mySections, number} from './nav';
import {Order, Orders} from './Orders';
import {Pay} from './Pay';
import {Costs, Money, Stats} from './Reports';
import {Privacy, Reports} from './Rights';
import {Alerts, Approvals, Audit, Matrix, Staff} from './Staff';
import {System} from './System';
import {Trash} from './Trash';
import {readBoard, type SystemView} from '../../shared/health';
import {api, can, Err, go, Logo, Seg, useLoad} from './ui';

/** #orders/abc?f=x -> man, ma, bo loc */
function route() {
  const [path, query = ''] = location.hash.slice(1).split('?');
  const [screen, id = ''] = path.split('/');
  // Link cu cua cai dat bot
  if (path === 'system/bot') return {screen: 'bot', id: '', query: new URLSearchParams()};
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
  const nav = mySections(me);
  const sec = nav.find(n => n.leaves.some(l => l.key === r.screen));
  const cur = sec?.leaves.find(l => l.key === r.screen);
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
        <nav className="nav">{nav.map(n => <a key={n.s.key} href={`#${n.leaves[0].key}`} className={n === sec ? 'on' : ''} aria-current={n === sec ? 'page' : undefined}><span className="no">{number(n.s)}</span>{n.s.label}{n.leaves.some(l => l.key === 'system') && mark}</a>)}</nav>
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
          <h1>{sec ? (r.id && r.screen === 'orders' ? 'Chi tiết đơn' : sec.s.label) : 'Không mở được'}</h1>
          <span className="chip env">Môi trường <b>{me.env}</b>{me.sandbox && ' · VNPAY sandbox'}</span>
          <span className="chip">Phạm vi <b>{ROLES[me.role].scope}</b></span>
          {((r.screen === 'home' && ['AD', 'DH', 'QV', 'TC', 'CS', 'RT', 'KT'].includes(me.role)) || ['pay', 'money', 'ai', 'costs', 'bills', 'calls', 'perf'].includes(r.screen)) && <Seg value={days} onPick={setDays} items={[['1', 'Hôm nay'], ['7', '7 ngày'], ['30', '30 ngày']]} />}
          {searchable && <form className="search" onSubmit={e => { e.preventDefault(); find(); }}><input aria-label="Tìm theo mã" placeholder={me.role === 'RT' ? 'Mã khiếu nại…' : 'Mã đơn, mã giao dịch, mã KN…'} value={q} onChange={e => setQ(e.target.value)} /></form>}
        </header>
        <div className="content" key={`${r.screen}/${r.id}`}>
          {sec && sec.leaves.length > 1 && !(r.id && ['users', 'claims', 'orders'].includes(r.screen)) && <div className="tabs"><div className="seg">{sec.leaves.map(l => <a key={l.key} href={`#${l.key}`} className={l === cur ? 'on' : ''} aria-current={l === cur ? 'page' : undefined}>{l.label}</a>)}</div></div>}
          {!cur ? <Err text="Vai trò của bạn không có mục này." />
            : r.screen === 'home' ? <Home days={days} />
            : r.screen === 'orders' ? (r.id ? <Order me={me} id={r.id} /> : <Orders me={me} query={r.query} />)
            : r.screen === 'trash' ? <Trash />
            : r.screen === 'users' ? (r.id ? <Customer id={r.id} /> : <Customers />)
            : r.screen === 'make' ? <Make me={me} />
            : r.screen === 'review' ? <Review me={me} />
            : r.screen === 'files' ? <Files key={r.query.toString()} me={me} query={r.query} />
            : r.screen === 'money' ? <Money days={days} />
            : r.screen === 'ai' ? <Ai days={days} />
            : r.screen === 'bills' ? <Bills days={days} />
            : r.screen === 'recon' ? <Recon />
            : r.screen === 'calls' ? <Calls days={days} />
            : r.screen === 'budget' ? <Budget />
            : r.screen === 'perf' ? <Perf days={days} />
            : r.screen === 'alerts' ? <Alerts />
            : r.screen === 'costs' ? <Costs days={days} />
            : r.screen === 'stats' ? <Stats query={r.query} />
            : r.screen === 'rights' ? <Matrix />
            : r.screen === 'bot' ? <BotSettings me={me} bot={sys.data?.board?.bot} />
            : r.screen === 'pay' ? <Pay me={me} query={r.query} days={days} focus={r.id || undefined} />
            : r.screen === 'claims' ? (r.id ? <Claim me={me} id={r.id} /> : <Claims me={me} query={r.query} />)
            : r.screen === 'reports' ? <Reports />
            : r.screen === 'privacy' ? <Privacy />
            : r.screen === 'system' ? <System load={sys} />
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
