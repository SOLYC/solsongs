// Chu ky link file (nhac, anh bia): HMAC bang owner token cua don.
const encoder = new TextEncoder();

export async function mediaSignature(ownerToken: string, key: string, expires: number): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(ownerToken), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(`${key}\n${expires}`)))].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Chu ky anh bia trong email: khong het han vi khach mo lai email luc nao cung phai thay anh. Khoa rieng nen chi mo duoc dung anh bia do. */
export const mailCoverSig = (ownerToken: string, key: string) => mediaSignature(ownerToken, `mail/${key}`, 0);

/** Link anh bia de dat vao email. */
export async function mailCoverUrl(ownerToken: string, path: string | null | undefined): Promise<string | null> {
  const key = /^\/api\/media\/(cover\/[A-Za-z0-9_/-]+)$/.exec(path ?? '')?.[1];
  return key ? `${path}?mail=${await mailCoverSig(ownerToken, key)}` : path ?? null;
}
