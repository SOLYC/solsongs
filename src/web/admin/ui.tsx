import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';
import type {Badge, Me, Perm} from '../../shared/admin';

/** Goi API quan tri. Het phien thi bao App ve man dang nhap. */
export async function api<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const r = await fetch(`/api/admin${path}`, {
    method,
    headers: method === 'GET' ? {} : {'Content-Type': 'application/json', 'X-Admin': '1'},
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  }).catch(() => {
    throw new Error('Không nối được máy chủ. Kiểm tra mạng rồi thử lại.');
  });
  const j = (await r.json().catch(() => null)) as (T & {error?: string; login?: boolean}) | null;
  if (r.status === 401 && j?.login) window.dispatchEvent(new Event('admin-logout'));
  if (!r.ok || !j) throw new Error(j?.error ?? 'Máy chủ không trả lời đúng. Thử lại sau ít phút.');
  return j;
}

export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{data: T | null; error: string; at: number}>({data: null, error: '', at: 0});
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    try {
      const data = await api<T>(path);
      if (n === seq.current) setState({data, error: '', at: Date.now()});
    } catch (e) {
      // Giu so cu tren man, kem loi: khong am tham hien so cu nhu so moi
      if (n === seq.current) setState(s => ({...s, error: (e as Error).message}));
    }
  }, [path]);
  useEffect(() => {
    setState({data: null, error: '', at: 0});
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  const setData = useCallback((data: T) => setState({data, error: '', at: Date.now()}), []);
  return {...state, reload, setData};
}

/** Chay mot thao tac ghi: khoa nut khi dang gui, giu loi de hien. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** true: xong; false: loi (dang hien o `error`) hoac dang ban. */
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return {busy, error, run, setError};
}

export const go = (to: string) => {
  location.hash = to;
};
export const can = (me: Me, p: Perm) => me.perms.includes(p) || me.delegations.some(d => d.perm === p && d.expiresAt > Date.now());

const tz = 'Asia/Ho_Chi_Minh';
const part = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('vi-VN', {timeZone: tz, ...o}).format(t);
export const day = (t: number) => part(t, {day: '2-digit', month: '2-digit', year: 'numeric'});
export const time = (t: number) => part(t, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
export const when = (t: number | null | undefined) => (t ? `${day(t).slice(0, 5)}\u00a0${time(t)}` : '—');
export const vnd = (n: number) => `${n.toLocaleString('vi-VN')}₫`;
export const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
  return m < 60 ? `${m}′` : m < 48 * 60 ? `${Math.round(m / 60)} giờ` : `${Math.round(m / 1440)} ngày`;
};
/** O datetime-local hieu theo gio Viet Nam, bat ke may dang o mui gio nao. */
export const toLocal = (t: number | null) => (t ? new Date(t + 7 * 3600_000).toISOString().slice(0, 16) : '');
export const fromLocal = (v: string) => (v ? Date.parse(`${v}:00+07:00`) : null);

/** ref cho form vua mo: cuon toi de nguoi dung thay. */
export const reveal = (el: HTMLElement | null) => el?.scrollIntoView({block: 'nearest'});

export const B = ({b}: {b: Badge}) => <span className={`b ${b.tone}`}>{b.text}</span>;
export const Err = ({text}: {text: string}) => (text ? <div className="err" role="alert">{text}</div> : null);
export const Empty = ({children}: {children: ReactNode}) => <div className="empty">{children}</div>;
export function Card({title, code, src, children, extra}: {title?: ReactNode; code?: string; src?: ReactNode; children?: ReactNode; extra?: ReactNode}) {
  return (
    <div className="card">
      {title && <h2>{code && <span className="code">{code}</span>}{title}{extra}</h2>}
      {src && <div className="src">{src}</div>}
      {children}
    </div>
  );
}
export function KV({rows}: {rows: [ReactNode, ReactNode][]}) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => [<dt key={`k${i}`}>{k}</dt>, <dd key={`v${i}`}>{v}</dd>])}
    </dl>
  );
}
export function Loading({error, reload}: {error: string; reload: () => void}) {
  return error ? <div className="card"><Err text={error} /><div className="row" style={{marginTop: 10}}><button className="btn" onClick={reload}>Thử lại</button></div></div> : <div className="card"><Empty>Đang tải…</Empty></div>;
}
export function Seg<T extends string>({value, items, onPick}: {value: T; items: [T, string][]; onPick: (v: T) => void}) {
  return (
    <div className="seg">
      {items.map(([k, l]) => <button key={k} className={k === value ? 'on' : ''} aria-pressed={k === value} onClick={() => onPick(k)}>{l}</button>)}
    </div>
  );
}
export function Logo() {
  return <div className="logo"><i>{[8, 16, 11, 18, 9].map((h, i) => <span key={i} style={{height: h}} />)}</i>Solsong <small>Admin</small></div>;
}
