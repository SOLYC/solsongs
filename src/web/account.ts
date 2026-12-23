// Tai khoan (thiet ke ref/solsongs-v3.2.html): goi API dang nhap bang ma email, va context "toi la ai" cho cac man.
import {createContext, useContext} from 'react';
import type {OrderView} from '../shared/catalog';
import {MOCK, mockSongs} from './api';
import {TERMS_VERSION, type PrivacyView} from '../shared/privacy';

/** termsOk: da dong y phien ban Dieu khoan hien tai. deleteAt: dang cho xoa tai khoan (ms). */
export type User = {email: string; name: string; createdAt: number; phone?: string | null; termsOk?: boolean; deleteAt?: number | null};

const MOCK_KEY = 'solsongs_mock_me';
const mockCodes = new Map<string, string>();

const errorOf = async (r: Response) => ((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`;

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

function mockMe(): User | null {
  try {
    return JSON.parse(localStorage.getItem(MOCK_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function setMockMe(u: User | null) {
  try {
    if (u) localStorage.setItem(MOCK_KEY, JSON.stringify(u));
    else localStorage.removeItem(MOCK_KEY);
  } catch {
    /* trinh duyet chan luu */
  }
}

/** Site key Cloudflare Turnstile (chong bot), may chu gui kem /api/me; rong = khong kiem. */
let siteKey = '';
export const turnstileSiteKey = () => siteKey;

/** `requireLogin` false: server dang tat bat buoc dang nhap, tao bai van can email da xac minh. */
export async function fetchMe(): Promise<{user: User | null; requireLogin: boolean}> {
  if (MOCK) return {user: mockMe(), requireLogin: false}; // giong production: nghe thu truoc, dang nhap sau
  const r = await fetch('/api/me');
  if (!r.ok) throw new Error(await errorOf(r));
  const j = (await r.json()) as {user: User | null; requireLogin?: boolean; turnstileSiteKey?: string | null};
  siteKey = j.turnstileSiteKey ?? '';
  return {user: j.user, requireLogin: j.requireLogin !== false};
}

/** Gui ma 6 so. `devCode` chi co khi chay local (DEV_LOGIN_CODES) hoac ?mock=1, de hien o "hop thu demo". */
export async function sendCode(email: string, turnstile = ''): Promise<{known: boolean; devCode?: string}> {
  if (MOCK) {
    const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    mockCodes.set(email, code);
    return {known: mockMe()?.email === email, devCode: code};
  }
  const r = await fetch('/api/auth/code', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Turnstile': turnstile}, body: JSON.stringify({email})});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function verifyCode(b: {email: string; code: string; name?: string; remember: boolean; ids: string[]; accept?: boolean}): Promise<User> {
  if (MOCK) {
    if (mockCodes.get(b.email) !== b.code) throw new Error('Mã chưa đúng, kiểm tra lại email nhé.');
    const old = mockMe();
    if (old?.email !== b.email && !b.accept) throw new Error('Hãy đồng ý Điều khoản sử dụng và Chính sách bảo mật để tạo tài khoản.');
    const u = old?.email === b.email ? old : {email: b.email, name: b.name?.trim() || 'Khách thử', createdAt: Date.now(), termsOk: true, deleteAt: null};
    setMockMe(u);
    return u;
  }
  return (await post<{user: User}>('/api/auth/verify', b)).user;
}

export async function logout(): Promise<void> {
  if (MOCK) return setMockMe(null);
  await post('/api/auth/logout', {});
}

export async function rename(name: string): Promise<User> {
  if (MOCK) {
    const u = {...mockMe()!, name: name.trim()};
    setMockMe(u);
    return u;
  }
  return (await post<{user: User}>('/api/me', {name})).user;
}

// ── Du lieu ca nhan (src/worker/privacy.ts) ──
const mockPv = (): PrivacyView => {
  const u = mockMe()!;
  const now = Date.now();
  return {
    email: u.email,
    name: u.name,
    phone: u.phone ?? null,
    createdAt: u.createdAt,
    lastLoginAt: now - 3600_000,
    termsVersion: TERMS_VERSION,
    termsAt: u.createdAt,
    deleteAt: u.deleteAt ?? null,
    consents: [{item: 'terms', granted: true, version: TERMS_VERSION, at: u.createdAt, device: 'Chrome · Windows · IP 14.232.x.x'}],
    log: [{action: 'name', oldValue: 'Anh', newValue: u.name, at: now - 86_400_000}],
    lastExport: null,
    counts: {songs: 3, drafts: 2},
  };
};

export async function fetchPrivacy(): Promise<PrivacyView> {
  if (MOCK) return mockPv();
  const r = await fetch('/api/privacy');
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export async function savePhone(phone: string): Promise<PrivacyView> {
  if (MOCK) {
    setMockMe({...mockMe()!, phone: phone || null});
    return mockPv();
  }
  return post<PrivacyView>('/api/privacy/phone', {phone});
}

/** Gui ma xac nhan cho doi email / tai du lieu / xoa tai khoan. */
export async function privacyCode(purpose: 'email' | 'export' | 'delete', newEmail?: string): Promise<{to: string; devCode?: string}> {
  if (MOCK) {
    const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    mockCodes.set(`${purpose}`, code);
    return {to: newEmail ?? mockMe()!.email, devCode: code};
  }
  return post('/api/privacy/code', {purpose, newEmail});
}

const mockCheck = (purpose: string, code: string) => {
  if (mockCodes.get(purpose) !== code) throw new Error('Mã chưa đúng, kiểm tra lại email nhé.');
};

export async function confirmEmailChange(code: string, newEmail: string): Promise<void> {
  if (MOCK) {
    mockCheck('email', code);
    setMockMe({...mockMe()!, email: newEmail});
    return;
  }
  await post('/api/privacy/email', {code});
}

export async function createExport(code: string): Promise<{id: string; url: string; expiresAt: number}> {
  if (MOCK) {
    mockCheck('export', code);
    return {id: 'mock', url: '#', expiresAt: Date.now() + 72 * 3600_000};
  }
  return post('/api/privacy/export', {code});
}

export async function requestDelete(code: string): Promise<number> {
  if (MOCK) {
    mockCheck('delete', code);
    const at = Date.now() + 30 * 86_400_000;
    setMockMe({...mockMe()!, deleteAt: at});
    return at;
  }
  return (await post<{deleteAt: number}>('/api/privacy/delete', {code, confirm: true})).deleteAt;
}

export async function cancelDelete(): Promise<void> {
  if (MOCK) return setMockMe({...mockMe()!, deleteAt: null});
  await post('/api/privacy/delete/cancel', {});
}

export async function acceptTerms(): Promise<void> {
  if (MOCK) return setMockMe({...mockMe()!, termsOk: true});
  await post('/api/privacy/terms', {accept: true});
}

/** Thu vien bai hat cua tai khoan. `ids`: cac bai tao tren trinh duyet nay truoc khi dang nhap, server gom vao tai khoan. */
export async function fetchSongs(ids: string[]): Promise<OrderView[]> {
  if (MOCK) return mockSongs();
  return (await post<{songs: OrderView[]}>('/api/me/songs', {ids})).songs;
}

export const normEmail = (s: string) => s.trim().toLowerCase().replace(/^mailto:/, '').replace(/[<>\s]/g, '');
export const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(s);

/** Mau avatar theo email va chu cai dau (giong v3.2). */
const COLORS: [string, string][] = [
  ['#FFC63D', '#F0506E'], ['#7A5AF8', '#F0506E'], ['#e47a35', '#c95a1e'], ['#3fbf9f', '#2f7ad8'],
  ['#F0506E', '#7A5AF8'], ['#ffb36b', '#e05a7a'], ['#5aa0f8', '#7A5AF8'],
];
export function avatarStyle(email: string) {
  let h = 0;
  for (const ch of email) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const c = COLORS[h % COLORS.length];
  return {background: `linear-gradient(135deg,${c[0]},${c[1]})`};
}
export function initials(name: string) {
  const w = name.replace(/\(.*?\)/g, '').trim().split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : w[0].slice(0, 2)) || '?';
}

/** Ai dang dang nhap + cac hanh dong tai khoan, App cung cap cho moi man ben trong. */
export type AccountCtx = {
  user: User | null;
  openAccount: () => void;
  /** Mo cong dang nhap. `then` chay sau khi dang nhap xong (vd tiep tuc thanh toan). */
  openGate: (o?: {kind?: 'acct' | 'listen' | 'pay' | 'chat'; title?: string; then?: () => void}) => void;
  /** Mo cua so tro chuyen; co `share` thi hien goi y gui bai do. Null khi khong co tro chuyen (chua dang nhap, ?mock=1). */
  openChat: ((share?: {orderId: string; title: string}) => void) | null;
  unread: number;
  convCount: number;
};
export const Account = createContext<AccountCtx>({user: null, openAccount: () => {}, openGate: () => {}, openChat: null, unread: 0, convCount: 0});
export const useAccount = () => useContext(Account);
