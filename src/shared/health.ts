// Ket qua tu kiem tra cua worker, watchdog doc qua ket noi noi bo (service binding), khong co duong cong khai.
import type {WatchPlan} from './watchSettings';

/** data: database, KV, cong VNPAY · keys: Gmail, vi RunningHub, Turnstile · llm: goi thu AI · orders: don hong, email ket, tien chua ghi nhan · modal: may dung video, doi giong. */
export type HealthGroup = 'data' | 'keys' | 'llm' | 'orders' | 'modal';

export type HealthCheck = {
  key: string;
  label: string;
  ok: boolean;
  /** Chi canh bao, chua hong (vd vi sap het). */
  soft?: boolean;
  /** Bao ngay lan dau, khong cho lan kiem tra thu hai (so lieu chac chan, khong phai loi mang). */
  now?: boolean;
  /** Ket qua tam, chua phai lan thu moi nhat: 2 phut sau kiem tra lai, khong cho du nhip. */
  again?: boolean;
  /** Mot cau cho nguoi doc. Khong bao gio chua khoa, email khach, cau chuyen hay loi bai hat. */
  note?: string;
};

export type VersionInfo = {id: string; tag: string; at: string};

/** Mot lan merge: ten va cac diem chinh trong PR. */
export type ReleaseItem = {sha: string; kind: 'new' | 'fix' | 'other'; title: string; points: string[]};
/** Cac lan merge gan nhat, moi nhat truoc; tools/deploy.mjs ghi luc deploy. */
export type Release = {sha: string; repo: string; items: ReleaseItem[]; /** Ban chinh co ma nhanh nay chua nhan, tinh luc deploy. */ mainOnly?: ReleaseItem[]};

/** Bang so sanh v1 voi ban chinh. */
export type Compare = {url: string; /** Ngay ghi tren bang. */ updated: string; /** Bang dung voi ban code nay (<meta name="sha">). */ sha: string; groups: {name: string; rows: {name: string; main: string; v1: string}[]}[]};

export type ProbeState = {state: 'running' | 'ok' | 'failed'; step: string; note?: string; ms: number};

// ── Bang tinh trang: watchdog lap, worker web giu trong KV, trang /admin hien ──
/** retry: vua loi mot lan, dang thu lai de xac nhan · wait: chua chay lan nao. */
export type BoardState = 'ok' | 'warn' | 'bad' | 'retry' | 'wait';
export type BoardItem = {key: string; label: string; state: BoardState; note?: string; at: number | null; /** Loi tu luc nao. */ since?: number; /** Nguoi nhan xu ly trong nhom Telegram. */ by?: string};
export type BoardEvent = {at: number; tone: 'bad' | 'warn' | 'ok' | 'info'; title: string; note?: string};
export type Board = {at: number; groups: {name: string; every: string; items: BoardItem[]}[]; events: BoardEvent[]; /** Nhom Telegram dang noi; khong co = chua noi. ok = lan goi gan nhat duoc. */ bot?: {ok: boolean; group: string; name: string; /** Link vao nhom; thieu = bot chua co quyen tao link moi. */ link?: string}};

/** Watchdog gui bang it nhat moi 5 phut; im lau hon the nay la co chuyen. */
const SILENT_MS = 15 * 60_000;
export function readBoard(b: Board, now = Date.now()) {
  const items = b.groups.flatMap(g => g.items);
  return {lost: now - b.at > SILENT_MS, bad: items.filter(i => i.state === 'bad'), warn: items.filter(i => i.state === 'warn')};
}

/** board = null: ban nay chua co watchdog theo doi. */
export type SystemView = {board: Board | null};

/** Mot don can nguoi xem. Chi ma don va ly do da rut gon, khong co email hay noi dung cua khach. */
export type TroubleOrder = {id: string; kind: 'failed' | 'stuck' | 'mail'; why: string; at: number; /** Khach da tu tao lai. */ redone?: boolean};
export type DayStats = {made: number; ready: number; failed: number; running: number; paid: number; vnd: number; simulated: boolean; avgMs: number | null; usd: number};

/** Chi tieu OpenAI app tu ghi, theo dau van tay key: tong tu truoc toi nay va 7 ngay gan day, USD. */
export type OpenAiSpend = Record<string, {total: number; week: number}>;

export interface HealthApi {
  version(): Promise<VersionInfo>;
  release(): Promise<Release | null>;
  /** null: khong co bang. */
  compare(): Promise<Compare | null>;
  check(groups: HealthGroup[]): Promise<HealthCheck[]>;
  /** Don hong 24 gio, don ket, email bao bai xong hong 7 ngay; moi nhat truoc. */
  trouble(): Promise<TroubleOrder[]>;
  /** So lieu mot ngay (gio VN), `ago` ngay truoc; 0 = hom nay. Khong tinh bai thu cua watchdog. */
  day(ago: number): Promise<DayStats>;
  openaiSpend(): Promise<OpenAiSpend>;
  /** Cai dat bot dang luu trong /admin. */
  plan(): Promise<WatchPlan>;
  /** Ma chia se cua mot bai dang mo duoc, de thu trang nghe. */
  shareCode(): Promise<string | null>;
  /** Bai hat thu moi ngay: tao that, gui email that ve chinh hop thu gui, xong thi xoa. */
  probeStart(): Promise<string>;
  probeState(id: string): Promise<ProbeState>;
  probeEnd(): Promise<void>;
  /** Nhan bang tinh trang de hien trong /admin. */
  report(board: Board): Promise<void>;
}
