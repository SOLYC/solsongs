// API tro chuyen (src/worker/chat.ts). Cookie phien di kem tu dong.
import type {ChatConv, ChatThread, ChatUser} from '../shared/chat';

const errorOf = async (r: Response) => ((await r.json().catch(() => null)) as {error?: string} | null)?.error ?? `Lỗi ${r.status}`;

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? undefined : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  if (!r.ok) throw new Error(await errorOf(r));
  return r.json();
}

export const listConvs = () => call<{convs: ChatConv[]; unread: number}>('/api/chat');
export const findUser = async (email: string) => (await call<{user: ChatUser | null}>(`/api/chat/users?email=${encodeURIComponent(email)}`)).user;
export const directWith = async (email: string) => (await call<{id: string}>('/api/chat/direct', {email})).id;
export const getThread = (id: string) => call<ChatThread>(`/api/chat/${id}`);
export const addMember = (id: string, email: string) => call<ChatThread>(`/api/chat/${id}/members`, {email});
export const sendText = (id: string, text: string) => call<ChatThread>(`/api/chat/${id}/messages`, {type: 'text', text});
export const sendSong = (id: string, orderId: string) => call<ChatThread>(`/api/chat/${id}/messages`, {type: 'song', orderId});
export const heart = (msgId: string) => call<{ok: boolean}>(`/api/chat/messages/${msgId}/heart`, {});
export const listen = (id: string, title: string) => call<{ok: boolean}>(`/api/chat/${id}/listen`, {title});
