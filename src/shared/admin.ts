// Vai tro, quyen va kieu du lieu cua /admin, dung chung web va worker.
// Ma quyen lay tu ma tran muc 25-28 cua ref/2-Solsong-Admin-v2.1. Web chi dung de an/hien; quyen that kiem o may chu.

export type Role = 'AD' | 'DH' | 'QT' | 'QV' | 'VH' | 'CS' | 'TC' | 'RT' | 'KT';
/** T tong hop, B nghiep vu, H ho so duoc giao, U chi khi co uy quyen con han. */
export type Scope = 'T' | 'B' | 'H' | 'U';

export const ROLES: Record<Role, {label: string; dept: string; scope: string}> = {
  AD: {label: 'Quản trị cao nhất', dept: 'Quản trị', scope: 'Toàn bộ trang quản trị'},
  DH: {label: 'Điều hành', dept: 'Ban điều hành', scope: 'Toàn công ty · chỉ xem'},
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
  R04: {label: 'Xem AI & API và chi tiêu của key', roles: {DH: 'T', QT: 'T', QV: 'T'}},
  R05: {label: 'Xem báo cáo', roles: {DH: 'T', QV: 'T', TC: 'T'}},
  R06: {label: 'Xem chi phí từng đơn', roles: {DH: 'T', QV: 'T'}},
  U01: {label: 'Xem khách hàng', roles: {CS: 'B', RT: 'B'}},
  U02: {label: 'Mở liên hệ và nội dung khách nhập', roles: {QV: 'B', VH: 'H', CS: 'H', RT: 'B'}},
  U03: {label: 'Khoá và mở khoá khách hàng', roles: {CS: 'B', RT: 'B'}},
  M01: {label: 'Xem sản xuất', roles: {DH: 'B', QV: 'B', VH: 'H'}},
  M02: {label: 'Duyệt sản phẩm máy nghi lỗi', roles: {QV: 'B', VH: 'H'}},
  M03: {label: 'Chạy lại đơn lỗi', roles: {QV: 'B', VH: 'H'}},
  M04: {label: 'Tặng khách lượt tạo lại', roles: {QV: 'B', VH: 'H', CS: 'H'}},
  M05: {label: 'Tặng gói cho khách', roles: {QV: 'B'}},
  O02: {label: 'Tra cứu đơn và quyền lợi', roles: {DH: 'B', QV: 'B', VH: 'H', CS: 'H', TC: 'H'}},
  O03: {label: 'Phân công', roles: {QV: 'B'}},
  O09: {label: 'Gửi lại thông báo giao', roles: {VH: 'H'}},
  O10: {label: 'Huỷ đơn', roles: {QV: 'B'}},
  O11: {label: 'Xem tên bài, nghe và xoá nội dung', roles: {}},
  F02: {label: 'Xem giao dịch VNPAY', roles: {DH: 'B', TC: 'B'}},
  F03: {label: 'Tra soát và ghi kết quả', roles: {TC: 'B'}},
  F05: {label: 'Lập đề nghị hoàn', roles: {TC: 'B'}},
  F06: {label: 'Duyệt hoặc từ chối hoàn', roles: {TC: 'U'}},
  F07: {label: 'Gửi lệnh hoàn', roles: {TC: 'U'}},
  F08: {label: 'Xem kết quả tài chính', roles: {DH: 'T', TC: 'T'}},
  F09: {label: 'Nhập chi phí hằng tháng', roles: {TC: 'B'}},
  C01: {label: 'Xem hàng chờ khiếu nại', roles: {DH: 'B', QV: 'B', CS: 'H', RT: 'H'}},
  C03: {label: 'Nhận khiếu nại', roles: {CS: 'B', RT: 'B'}},
  C04: {label: 'Xử lý khiếu nại', roles: {CS: 'H', RT: 'H'}},
  C05: {label: 'Trả kết quả tra soát', roles: {TC: 'B', QV: 'B'}},
  C06: {label: 'Xem yêu cầu dữ liệu cá nhân', roles: {RT: 'H'}},
  C08: {label: 'Đề nghị gỡ hoặc giữ bài', roles: {RT: 'H'}},
  C09: {label: 'Duyệt gỡ hoặc giữ bài', roles: {RT: 'U'}},
  C10: {label: 'Xem hiệu suất hỗ trợ', roles: {DH: 'T', QV: 'T'}},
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
/** So tong hop dau trang chu; phan nao vai tro khong duoc xem thi null. */
export type Overview = {
  orders: {made: number; prevMade: number; paid: number; prevPaid: number; running: number; delivered: number; failed: number; refunded: number; video: number} | null;
  money: {revenue: number; prevRevenue: number; refunded: number; aiUsd: number; /** May chu, nhan su, phi cong: phan da nhap, chia theo ngay. */ fixedVnd: number; fixedMissing: boolean} | null;
  customers: {fresh: number; prevFresh: number; returning: number; paying: number} | null;
};
export type HomeView = {overview: Overview; tasks: HomeTask[]; taskTotal: number; blocks: HomeBlock[]; alerts: {tone: 'p1' | 'p2' | 'stale'; tag: string; text: string; go?: string}[]; at: number};

/** Quy doi tam tinh. Dot 3 dua vao Cau hinh. */
export const USD_VND = 26_000;
/** Han ban giao: bai hat tinh tu luc tao, acoustic tu luc tra tien, video ban hat tu luc khach bam quay. */
/** Phi cong thanh toan, uoc tinh tren doanh thu. */
export const VNPAY_FEE = 0.011;
export const DUE_MIN = {song: 15, sing: 60};

// ── Don ──
/** video: co mua Video ban hat hoac Video anh. */
export type OrderKind = 'video' | 'music';
export const KIND: Record<OrderKind, Badge> = {video: {tone: 'info', text: 'Video'}, music: {tone: 'none', text: 'Music Only'}};
/** De nhan ra bai truoc khi xoa. videos: 'sing', '9:16', '16:9'. */
export type SongInfo = {title: string | null; cover: boolean; occasion: string | null; takes: number; sec: number | null; acoustic: boolean; videos: string[]; playable: boolean};
export type TrashView = {rows: {id: string; orderId: string; what: 'all' | 'video'; reason: string; by: string; at: number; /** null: khong tu xoa han (ban thu). */ purgeAt: number | null; song: SongInfo | null}[]};
export type TrashResult = {done: number; skipped: {id: string; why: string}[]};
export type OrderListRow = {id: string; createdAt: number; customer: string; products: string[]; pay: Badge; make: Badge | null; deliver: Badge; waitingSince: number | null; assignee: string | null;
  kind: OrderKind; /** Mot trang thai gop de doc nhanh trong danh sach. */ state: Badge; paid: number; /** Chi Quan tri cao nhat (O11). */ song?: SongInfo; /** Han ban giao cua viec dang lam; null: khong con gi phai giao. */ dueAt: number | null;
  /** Vi sao email giao bai chua toi khach; null: khong co loi. */ mail: string | null};
export type MailIssue = {state: Badge; why: string; fault: string; tried: string; /** Hop thu gui luc nay. */ box: Badge};
export type OrderList = {rows: OrderListRow[]; total: number; page: number; pageSize: number; staff: {id: string; name: string}[]};
/** Goi tang duoc. Khong co Video ban hat vi moi video ton nhieu tien may. */
export const GIFTS = {
  download: {label: 'Tải về chất lượng cao', note: 'Khách tải được MP3, WAV và lời bài hát. Không tốn thêm tiền máy.'},
  karaoke: {label: 'Karaoke', note: 'Tốn thêm tiền máy tách giọng nếu bài chưa tách.'},
  acoustic: {label: 'Bản acoustic', note: 'Máy thu ngay sau khi tặng, tốn thêm một lượt tạo nhạc.'},
  slideshow: {label: 'Video ảnh kỷ niệm', note: 'Khách tự thêm ảnh rồi tạo video.'},
} as const;
export type GiftId = keyof typeof GIFTS;
export type OrderDetail = OrderListRow & {
  /** Goi con tang duoc cho don nay; null: khong co quyen hoac don chua tang duoc. `no`: vi sao khong tang duoc goi do. */
  giftable: {id: GiftId; vnd: number; no: string | null}[] | null;
  /** Co dia chi de bao khach khong. */
  giftMail: boolean;
  states: {label: string; value: string; tone: Tone}[];
  facts: [string, string][];
  versions: {name: string; sent: boolean; cells: Badge[]}[];
  regensUsed: number;
  regensMax: number;
  payments: PaymentRow[];
  timeline: {at: number; kind: 'sys' | 'pay' | 'staff' | 'err'; text: string; who: string}[];
  claims: {id: string; issue: string; status: Badge}[];
  /** Khach chon gi (khong phai noi dung rieng). */
  wish: [string, string][];
  cost: {music: number; video: number} | null;
  redo: {at: number; note: string | null} | null;
  mailIssue: MailIssue | null;
  cancelled: {at: number; reason: string} | null;
  can: {assign: boolean; resend: boolean; reveal: boolean; rerun: boolean; gift: boolean; cancel: boolean; redoDone: boolean; trash: boolean};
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
  rating: number | null;
  can: {take: boolean; work: boolean; result: boolean; assign: boolean; gift: boolean; redo: boolean};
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
export type AuditRow = {at: number; who: string; role: string | null; perm: string; action: string; target: string | null; ok: boolean; reason: string | null; from: string | null; to: string | null};
export type AuditView = {rows: AuditRow[]; staff: {id: string; name: string}[]};
export type AlertKind = 'country' | 'views' | 'codes';
export type AlertRow = {id: string; at: number; what: string; who: string; seen: string | null; canLock: boolean};
export type PrivacyRow = {customer: string; what: string; at: number; dueAt: number | null};

// ── Khach hang ──
export type CustomerGroup = 'none' | 'new' | 'back';
export const GROUP: Record<CustomerGroup, Badge> = {none: {tone: 'none', text: 'Chưa mua'}, new: {tone: 'info', text: 'Mới'}, back: {tone: 'ok', text: 'Quay lại'}};
export type CustomerRow = {ref: string; name: string; email: string; group: CustomerGroup; paidOrders: number; total: number; locked: boolean; createdAt: number};
export type CustomerList = {rows: CustomerRow[]; total: number; page: number; pageSize: number};
export type CustomerDetail = CustomerRow & {
  phone: string | null; lastLoginAt: number | null; made: number;
  lock: {at: number; by: string; reason: string} | null;
  orders: {id: string; at: number; products: string[]; paid: number; state: Badge; open: boolean}[];
  payments: {ref: string; orderId: string; at: number; amount: number; status: Badge}[];
  claims: {id: string; issue: string; status: Badge}[];
  can: {reveal: boolean; lock: boolean};
};

// ── San xuat ──
export type MakeJob = {id: string; badge: Badge; at: number; dueAt: number | null};
export type MakeView = {lanes: {name: string; total: number; jobs: MakeJob[]}[]};
export type ReviewRow = {id: string; at: number; /** Khong ai duyet thi tu giao luc nay. */ autoAt: number; dur: number; clips: {n: number; why: string}[]; reshootUsd: number; videoUrl: string | null};
export type FileRow = {orderId: string; name: string; kind: 'Nhạc' | 'Video'; at: number | null; size: number | null; inUse: boolean; note: string | null};
export type FileList = {rows: FileRow[]; page: number; more: boolean};

// ── Tai chinh, bao cao ──
export type AiLine = {label: string; usd: number; provider: string};
/** vnd null: chua nhap. part: moi nhap mot phan cua ky. */
export type FixedCost = {label: string; vnd: number | null; part: boolean};
export type CostItem = {key: string; label: string; group: string; unit: 'usd' | 'vnd'};
export const COST_ITEMS: CostItem[] = [
  {key: 'modal', label: 'Modal', group: 'Máy chủ', unit: 'usd'},
  {key: 'cloudflare', label: 'Cloudflare', group: 'Máy chủ', unit: 'usd'},
  {key: 'staff', label: 'Nhân sự', group: 'Nhân sự', unit: 'vnd'},
  {key: 'other', label: 'Khoản khác', group: 'Khoản khác', unit: 'vnd'},
];
export type BillsView = {ai: AiLine[]; month: string; canEdit: boolean; gross: number; fee: number; items: (CostItem & {amount: number | null; note: string | null; by: string | null; at: number | null})[]};
export type ReconList = {n: number; vnd: number; rows: {ref: string; vnd: number; note: string}[]};
export type ReconView = {month: string; canRun: boolean; canReport: boolean; run: {at: number; by: string; match: ReconList; noUs: ReconList; noVnp: ReconList; diff: ReconList; sim: number; dup: number} | null};
export type PerfView = {replyMs: number | null; doneMs: number | null; in12: number | null; rating: number | null; rated: number; staff: {name: string; open: number; closed: number; replyMs: number | null; rating: number | null; rated: number}[]};
/** aiUsd null: khong do duoc theo don. */
export type ProductProfit = {label: string; orders: number; vnd: number; aiUsd: number | null};
export type MoneyView = {revenue: number; refunded: number; ai: AiLine[]; fixed: FixedCost[]; songs: number; avgSongUsd: number | null; products: {label: string; orders: number; vnd: number}[]; /** Tien viet loi, tach giong chi ghi tu ngay nay. */ spendFrom: string | null};
export type StatsBy = 'day' | 'month' | 'quarter';
export type StatsView = {
  by: StatsBy; series: {label: string; vnd: number; orders: number}[]; products: {label: string; orders: number; vnd: number}[];
  funnel: {ready: number; clicked: number; paid: number};
  speed: {songMs: number | null; songs: number; videoMs: number | null; videos: number; onTime: number | null};
  profit: ProductProfit[];
  /** wasteUsd: tien nhac cua bai tao xong ma khach khong mua. */
  ai: {usd: number; vnd: number; orders: number; wasteUsd: number; wasteSongs: number};
};
export type CostRow = {id: string; at: number; kind: OrderKind; music: number; video: number; paid: number};

// ── AI & API ──
export type SpendKind = 'song' | 'acoustic' | 'regen' | 'voice' | 'stem' | 'sing' | 'mv' | 'llm' | 'support' | 'compose' | 'hear' | 'probe' | 'whisper';
export const SPEND_LABEL: Record<SpendKind, string> = {
  song: 'Tạo bài hát', regen: 'Tạo lại bài', acoustic: 'Bản acoustic', voice: 'Đổi sang giọng khách', stem: 'Tách giọng', sing: 'Quay video bạn hát', mv: 'Phim ca nhạc', llm: 'Viết lời, soát ảnh', support: 'Trợ lý hỗ trợ khách', compose: 'Gợi ý khi tạo bài trong chat', hear: 'Khách nói trong chat', probe: 'Bot tự kiểm tra, 30 phút một lần', whisper: 'Nghe lời để khớp chữ',
};
export type KeySpend = {name: string; provider: string; /** Key dang cam tren ban nay hay key truoc do. */ current: boolean; from: string | null; to: string | null; total: number; period: number; calls: number; lines: {label: string; calls: number; usd: number; tokens: number}[]};
export type AiView = {providers: {name: string; use: string; state: Badge; note: string | null; balance: string | null; keySet: boolean}[]; keys: KeySpend[]; site: string};
export type CallRow = {name: string; calls: number; fails: number; midMs: number | null; tokens: number; usd: number; errors: string[]};
export type CallsView = {since: number | null; rows: CallRow[]};
export type BudgetView = {budget: number; walletLow: number; walletEmpty: number; spent: number; /** Tien thang nay gom nhung gi, lon truoc. */ parts: {label: string; provider: string; usd: number}[]; /** Muc key bat dau ghi giua thang nay: ghi tu ngay nao, thieu bao nhieu so voi `spent`. */ gap: {since: string; usd: number} | null; wallet: number | null; canEdit: boolean; demo: boolean};
