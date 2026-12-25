// Lop ngoai cung cua /admin: Cloudflare Access. Worker tu kiem JWT Cf-Access-Jwt-Assertion (chu ky RS256 theo JWKS cua team,
// aud, iss, han), nen request di thang vao *.workers.dev hoac lach qua Access van bi chan. Email trong JWT phai trung nhan vien.
import type {Env} from '../pipeline';

type Jwk = JsonWebKey & {kid?: string};
let jwks: {team: string; at: number; keys: Jwk[]} | null = null;
const JWKS_TTL = 3600_000;
const LEEWAY_S = 60;

const b64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), ch => ch.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(b64url(s))) as Record<string, unknown>;

async function keys(team: string, refresh = false): Promise<Jwk[]> {
  if (!refresh && jwks?.team === team && Date.now() - jwks.at < JWKS_TTL) return jwks.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`access_certs_${r.status}`);
  const k = ((await r.json()) as {keys?: Jwk[]}).keys ?? [];
  jwks = {team, at: Date.now(), keys: k};
  return k;
}

/** Tra ve email da xac thuc boi Access, hoac null neu JWT thieu, sai, het han hoac khong dung ung dung. */
export async function accessEmail(env: Env, token: string | undefined, now = Date.now()): Promise<string | null> {
  const team = env.CF_ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const aud = env.CF_ACCESS_AUD?.trim();
  if (!team || !aud || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const head = json(parts[0]);
    const body = json(parts[1]);
    if (head.alg !== 'RS256' || typeof head.kid !== 'string') return null;
    let jwk = (await keys(team)).find(k => k.kid === head.kid);
    if (!jwk) jwk = (await keys(team, true)).find(k => k.kid === head.kid); // Access xoay khoa
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const auds = Array.isArray(body.aud) ? body.aud : [body.aud];
    const s = Math.floor(now / 1000);
    if (!auds.includes(aud) || body.iss !== `https://${team}`) return null;
    if (typeof body.exp !== 'number' || body.exp + LEEWAY_S < s) return null;
    if (typeof body.nbf === 'number' && body.nbf - LEEWAY_S > s) return null;
    return typeof body.email === 'string' ? body.email.trim().toLowerCase() : null;
  } catch (e) {
    console.error('access_verify_failed', e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Dang nhap gia lap: CHI ban thu v1 (APP_ENV=staging) va phai bat ADMIN_LOGIN_MOCK. Ban chinh khong bao gio.
 *  Ai cung vao duoc, nen khong duoc bat khi v1 dung chung database voi ban chinh (tools/check_branch.mjs chan deploy). */
export const mockLogin = (env: Env) => env.APP_ENV === 'staging' && env.ADMIN_LOGIN_MOCK === 'true';
/** Ngoai may dev va ban thu dang gia lap, Access la bat buoc. */
export const accessRequired = (env: Env) => env.APP_ENV !== 'local' && !mockLogin(env);
