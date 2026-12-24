// Vai tro, quyen va kieu du lieu cua /admin, dung chung web va worker.
// Ma quyen lay tu ma tran muc 25-28 cua ref/2-Solsong-Admin-v2.1. Web chi dung de an/hien; quyen that kiem o may chu.

export type Role = 'AD' | 'DH' | 'QT' | 'QV' | 'VH' | 'CS' | 'TC' | 'RT' | 'KT';
/** T tong hop, B nghiep vu, H ho so duoc giao, U chi khi co uy quyen con han. */
export type Scope = 'T' | 'B' | 'H' | 'U';

export const ROLES: Record<Role, {label: string; dept: string; scope: string}> = {
  AD: {label: 'Quản trị cao nhất', dept: 'Quản trị', scope: 'Toàn bộ trang quản trị'},
  DH: {label: 'Điều hành', dept: 'Ban điều hành', scope: 'Toàn công ty · số tổng hợp'},
  QT: {label: 'Quản trị truy cập', dept: 'Quản trị', scope: 'Tài khoản nhân viên'},
  QV: {label: 'Trưởng vận hành', dept: 'Vận hành', scope: 'Vận hành · toàn bộ hàng chờ'},
  VH: {label: 'Nhân viên vận hành', dept: 'Vận hành', scope: 'Đơn được giao'},
  CS: {label: 'Chăm sóc khách hàng', dept: 'Hỗ trợ', scope: 'Vụ việc được giao'},
  TC: {label: 'Tài chính', dept: 'Tài chính', scope: 'Giao dịch VNPAY'},
  RT: {label: 'Quyền riêng tư và nội dung', dept: 'Pháp chế', scope: 'Vụ việc được giao'},
  KT: {label: 'Kiểm soát nội bộ', dept: 'Kiểm soát', scope: 'Nhật ký đã lọc'},
};

/** Chi cac quyen da lam o giai doan 1. Vai tro khong co trong dong = khong co quyen.
 *  AD khong ghi o day: scopeOf cho AD moi quyen, ke ca quyen U ma khong can uy quyen. Luat hai nguoi so theo id nhan vien nen AD van khong tu duyet duoc viec minh lap. */
export const PERMS = {
  R01: {label: 'Mở trang chủ vai trò', roles: {DH: 'T', QT: 'T', QV: 'T', VH: 'T', CS: 'T', TC: 'T', RT: 'T', KT: 'T'}},
  R02: {label: 'Xem tình trạng hệ thống', roles: {DH: 'T', QT: 'T', QV: 'T', VH: 'T'}},
  R03: {label: 'Đổi cài đặt bot cảnh báo', roles: {QT: 'B'}},
  O02: {label: 'Tra cứu đơn và quyền lợi', roles: {QV: 'B', VH: 'H', CS: 'H', TC: 'H'}},
  O03: {label: 'Phân công', roles: {QV: 'B'}},
  O09: {label: 'Gửi lại thông báo giao', roles: {VH: 'H'}},
  F02: {label: 'Xem giao dịch VNPAY', roles: {TC: 'B'}},
  F03: {label: 'Tra soát và ghi kết quả', roles: {TC: 'B'}},
  F05: {label: 'Lập đề nghị hoàn', roles: {TC: 'B'}},
  F06: {label: 'Duyệt hoặc từ chối hoàn', roles: {TC: 'U'}},
  F07: {label: 'Gửi lệnh hoàn', roles: {TC: 'U'}},
  C01: {label: 'Xem hàng chờ khiếu nại', roles: {QV: 'B', CS: 'H', RT: 'H'}},
  C03: {label: 'Nhận khiếu nại', roles: {CS: 'B', RT: 'B'}},
  C04: {label: 'Xử lý khiếu nại', roles: {CS: 'H', RT: 'H'}},
  C05: {label: 'Trả kết quả tra soát', roles: {TC: 'B', QV: 'B'}},
  C06: {label: 'Xem yêu cầu dữ liệu cá nhân', roles: {RT: 'H'}},
  C08: {label: 'Đề nghị gỡ hoặc giữ bài', roles: {RT: 'H'}},
  C09: {label: 'Duyệt gỡ hoặc giữ bài', roles: {RT: 'U'}},
  A01: {label: 'Xem nhân sự', roles: {QT: 'B'}},
  A02: {label: 'Đề nghị cấp, đổi quyền', roles: {QT: 'B'}},
  A03: {label: 'Duyệt truy cập và ủy quyền', roles: {DH: 'U'}},
  A04: {label: 'Khoá, thu hồi phiên và ủy quyền', roles: {QT: 'B'}},
  A05: {label: 'Xem nhật ký', roles: {KT: 'B', QT: 'B'}},
} as const satisfies Record<string, {label: string; roles: Partial<Record<Role, Scope>>}>;
export type Perm = keyof typeof PERMS;

export const scopeOf = (role: Role, perm: Perm): Scope | null => role === 'AD' ? 'B' : ((PERMS[perm].roles as Partial<Record<Role, Scope>>)[role] ?? null);
export const isRole = (v: unknown): v is Role => typeof v === 'string' && Object.hasOwn(ROLES, v);
export const isPerm = (v: unknown): v is Perm => typeof v === 'string' && Object.hasOwn(PERMS, v);
/** Quyen co the uy quyen cho mot vai tro. */
export const delegable = (role: Role): Perm[] => (Object.keys(PERMS) as Perm[]).filter(p => scopeOf(role, p) === 'U');
export const permsOf = (role: Role): Perm[] => (Object.keys(PERMS) as Perm[]).filter(p => scopeOf(role, p) && scopeOf(role, p) !== 'U');

export type Delegation = {id: string; perm: Perm; limitVnd: number | null; expiresAt: number};
export type Me = {id: string; name: string; email: string; role: Role; perms: Perm[]; delegations: Delegation[]; env: string; sandbox: boolean;
  /** Ban thu v1: tai khoan tester tu doi vai tro de thu. */
  canSwitchRole?: boolean};

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'none';
export type Badge = {tone: Tone; text: string};

// ── Trang chu ──
export type HomeTask = {tone: Tone; tag: string; title: string; sub: string; at: number | null; go: string};
export type HomeBlock = {
  code: string;
  name: string;
  /** null = chua co nguon: hien o soc, khong hien so 0. */
  src: string | null;
  note?: string;
  kpis?: {v: string; l: string}[];
  bars?: {label: string; v: number}[];
  parts?: {label: string; v: number; tone: Tone}[];
  rows?: {id: string; text: string; at: number}[];
  go?: string;
};
export type HomeView = {tasks: HomeTask[]; taskTotal: number; blocks: HomeBlock[]; alerts: {tone: 'p1' | 'p2' | 'stale'; tag: string; text: string; go?: string}[]; at: number};

// ── Don ──
export type OrderListRow = {id: string; createdAt: number; customer: string; products: string[]; pay: Badge; make: Badge | null; deliver: Badge; waitingSince: number | null; assignee: string | null};
export type OrderDetail = OrderListRow & {
  states: {label: string; value: string; tone: Tone}[];
  facts: [string, string][];
  versions: {name: string; sent: boolean; cells: Badge[]}[];
  regensUsed: number;
  regensMax: number;
  payments: PaymentRow[];
  timeline: {at: number; kind: 'sys' | 'pay' | 'staff' | 'err'; text: string; who: string}[];
  claims: {id: string; issue: string; status: Badge}[];
  can: {assign: boolean; resend: boolean};
  staff: {id: string; name: string}[];
};

// ── Thanh toan, hoan ──
export type PaymentRow = {ref: string; orderId: string; createdAt: number; paidAt: number | null; amount: number; status: Badge; items: string[]; missing: string[]; issue: string | null; refundable: number};
export type RefundStatus = 'pending' | 'returned' | 'rejected' | 'approved' | 'sending' | 'sent' | 'unknown' | 'done' | 'failed';
export const REFUND_LABEL: Record<RefundStatus, Badge> = {
  pending: {tone: 'warn', text: 'Chờ duyệt'},
  returned: {tone: 'warn', text: 'Trả lại bổ sung'},
  rejected: {tone: 'none', text: 'Từ chối'},
  approved: {tone: 'info', text: 'Đã duyệt, chưa gửi lệnh'},
  sending: {tone: 'warn', text: 'Đang gửi lệnh'},
  sent: {tone: 'info', text: 'Đã gửi lệnh, chờ xác nhận'},
  unknown: {tone: 'bad', text: 'Chưa rõ kết quả, cần đối soát'},
  done: {tone: 'ok', text: 'Đã xác nhận hoàn'},
  failed: {tone: 'bad', text: 'Thất bại'},
};
export type RefundView = {
  id: string; ref: string; orderId: string; paid: number; refunded: number; amount: number; reason: string;
  customerAt: number | null; basisAt: number | null; window: Badge;
  createdBy: string; createdAt: number; version: number; status: RefundStatus;
  decidedBy: string | null; decidedAt: number | null; decideReason: string | null; dueAt: number | null;
  sentBy: string | null; sentAt: number | null; providerCode: string | null; closedAt: number | null; evidence: string | null;
  can: {edit: boolean; decide: boolean; send: boolean; confirm: boolean; why: string | null};
};
export type PayView = {
  kpis: {gross: number; prevGross: number; refunded: number; refundCount: number; net: number; orders: number};
  counts: Record<PayFilter, number>;
  rows: PaymentRow[];
  refunds: RefundView[];
};
export type PayFilter = 'check' | 'paid' | 'pending' | 'failed';

// ── Khieu nai ──
export const CLAIM_CLOSE = ['Đã giải quyết', 'Đã hoàn tiền', 'Không đủ căn cứ', 'Khách không phản hồi', 'Trùng vụ khác'];
export type ClaimRow = {id: string; createdAt: number; kind: string; issue: string; orderId: string | null; assignee: string | null; status: Badge; firstReplyAt: number | null; closed: boolean; mine: boolean; canTake: boolean};
export type ClaimDetail = ClaimRow & {
  team: 'CS' | 'RT';
  customer: string; accountMatch: boolean; mails: {ack: Badge; notify: Badge};
  description: string | null; orderRef: string | null; links: string | null; work: string | null; role: string | null;
  files: {name: string; url: string}[];
  events: {at: number; who: string; type: string; body: string | null; mail: Badge | null}[];
  can: {take: boolean; work: boolean; result: boolean; assign: boolean};
  staff: {id: string; name: string}[];
};

// ── Bao cao bai hat ──
export type SongReportRow = {orderId: string; reasons: {label: string; n: number}[]; notes: string[]; reporters: number; lastAt: number; state: Badge; removed: boolean; listenUrl: string | null; pending: ApprovalView | null};

// ── Nhan su ──
export type ApprovalKind = 'invite' | 'role' | 'delegate' | 'unlock' | 'reset_mfa' | 'song_hide' | 'song_clear';
export const APPROVAL_LABEL: Record<ApprovalKind, string> = {
  invite: 'Mời nhân viên', role: 'Đổi vai trò', delegate: 'Cấp ủy quyền', unlock: 'Mở khoá tài khoản', reset_mfa: 'Đặt lại mã ứng dụng',
  song_hide: 'Gỡ bài khỏi link chia sẻ', song_clear: 'Giữ bài, không vi phạm',
};
export type ApprovalView = {id: string; kind: ApprovalKind; target: string; lines: [string, string][]; reason: string; createdBy: string; createdAt: number; status: string; decidedBy: string | null; canDecide: boolean};
export type StaffRow = {id: string; email: string; name: string; role: Role; status: 'invited' | 'active' | 'locked'; mfa: boolean; lastLoginAt: number | null; sessions: number; delegations: Delegation[]; self: boolean};
export type AuditRow = {at: number; who: string; role: string | null; perm: string; action: string; target: string | null; ok: boolean; reason: string | null};
export type PrivacyRow = {customer: string; what: string; at: number; dueAt: number | null};
