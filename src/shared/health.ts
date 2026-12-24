// Ket qua tu kiem tra cua worker, watchdog doc qua ket noi noi bo (service binding), khong co duong cong khai.

/** data: database, KV · keys: Gmail, vi RunningHub, Turnstile · llm: goi thu AI · orders: don hong, email ket · modal: may dung video, doi giong. */
export type HealthGroup = 'data' | 'keys' | 'llm' | 'orders' | 'modal';

export type HealthCheck = {
  key: string;
  label: string;
  ok: boolean;
  /** Chi canh bao, chua hong (vd vi sap het). */
  soft?: boolean;
  /** Bao ngay lan dau, khong cho lan kiem tra thu hai (so lieu chac chan, khong phai loi mang). */
  now?: boolean;
  /** Mot cau cho nguoi doc. Khong bao gio chua khoa, email khach, cau chuyen hay loi bai hat. */
  note?: string;
};

export type VersionInfo = {id: string; tag: string; at: string};

export type ProbeState = {state: 'running' | 'ok' | 'failed'; step: string; note?: string; ms: number};

export interface HealthApi {
  version(): Promise<VersionInfo>;
  check(groups: HealthGroup[]): Promise<HealthCheck[]>;
  /** Ma chia se cua mot bai dang mo duoc, de thu trang nghe. */
  shareCode(): Promise<string | null>;
  /** Bai hat thu moi ngay: tao that, gui email that ve chinh hop thu gui, xong thi xoa. */
  probeStart(): Promise<string>;
  probeState(id: string): Promise<ProbeState>;
  probeEnd(): Promise<void>;
}
