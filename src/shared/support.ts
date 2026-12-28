// Tro ly ho tro khach: khuon du lieu giua worker (src/worker/supportChat.ts) va khung chat (src/web/Support.tsx).
export const SUPPORT_TEXT_MAX = 500;
/** Luu doan chat bao nhieu ngay, va so cau moi ngay. */
export const SUPPORT_KEEP_DAYS = 30;
export const SUPPORT_DAILY = {user: 30, guest: 10};

/** The du lieu lay thang tu database, khong phai chu AI viet. */
export type SupportCard = {label: string; title: string; rows: [string, string][]; status: {tone: 'ok' | 'bad' | 'wip' | 'off'; text: string}};
/** Dien san trang /khieu-nai; khach tu xem lai va bam gui. */
export type ClaimPrefill = {issue: string; orderId: string; description: string};
export type SupportAct = {kind: 'create' | 'login' | 'claim' | 'song' | 'songs' | 'account'; label: string; /** Chi voi 'song'. */ orderId?: string};
export type SupportMeta = {card?: SupportCard; acts?: SupportAct[]; claim?: ClaimPrefill};
export type SupportMsg = SupportMeta & {id: string; mine: boolean; text: string; at: number};
export type SupportThread = {messages: SupportMsg[]; /** Con bao nhieu cau hom nay. */ left: number};
