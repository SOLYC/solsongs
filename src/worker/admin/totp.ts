// TOTP (RFC 6238, SHA-1, 6 so, 30 giay) cho app xac thuc, va ma hoa khoa TOTP truoc khi luu D1.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const enc = new TextEncoder();

export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0, acc = 0, out = '';
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32[(acc >> bits) & 31];
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

function decode32(s: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let bits = 0, acc = 0;
  for (const ch of s) {
    acc = (acc << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
      acc &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(out);
}

export async function totpAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', decode32(secret), {name: 'HMAC', hash: 'SHA-1'}, false, ['sign']);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(step / 2 ** 32));
  msg.setUint32(4, step >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg.buffer));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

/** Tra ve buoc khop (lech toi da 1 buoc) va moi hon `after`, hoac null. */
export async function checkTotp(secret: string, code: string, after: number, now = Date.now()): Promise<number | null> {
  const cur = Math.floor(now / 30_000);
  for (const step of [cur - 1, cur, cur + 1]) if (step > after && (await totpAt(secret, step)) === code) return step;
  return null;
}

async function aes(key: string) {
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(`solsong-admin-totp|${key}`)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export async function seal(key: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await aes(key), enc.encode(text));
  return `${b64(iv)}.${b64(new Uint8Array(ct))}`;
}
export async function open(key: string, sealed: string): Promise<string> {
  const [iv, ct] = sealed.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: unb64(iv)}, await aes(key), unb64(ct)));
}
