// Khieu nai (trang /khieu-nai, mockup mockups/khieu-nai.html): danh sach dung chung cho web va worker.

export type ClaimKind = 'service' | 'copyright';

export const CLAIM_KINDS: Record<ClaimKind, {label: string; icon: string; blurb: string}> = {
  service: {label: 'Dịch vụ & thanh toán', icon: '🧾', blurb: 'Bài lỗi, chưa nhận bài, trừ tiền nhưng chưa mở khoá, muốn hoàn tiền…'},
  copyright: {label: 'Bản quyền & nội dung', icon: '©', blurb: 'Bài hát, lời hay hình dùng tác phẩm hoặc thông tin của bạn khi chưa được phép.'},
};

export const CLAIM_ISSUES: Record<ClaimKind, string[]> = {
  service: [
    'Bài hát bị lỗi / không nghe được',
    'Chưa nhận được bài',
    'Đã thanh toán nhưng bài chưa mở khoá',
    'Bị trừ tiền 2 lần',
    'Muốn hoàn tiền',
    'Lời / giọng hát không đúng như mô tả',
    'Khác',
  ],
  copyright: [
    'Lời bài hát chép từ tác phẩm của tôi',
    'Giai điệu giống tác phẩm của tôi',
    'Dùng hình ảnh của tôi',
    'Dùng tên / thông tin cá nhân của tôi',
    'Nội dung xúc phạm, sai sự thật',
    'Khác',
  ],
};

export const CLAIMANT_ROLES = ['Chủ sở hữu / tác giả', 'Người được chủ sở hữu uỷ quyền', 'Người có hình ảnh / thông tin bị dùng'];

export const CLAIM_LIMITS = {
  nameMax: 120,
  phoneMax: 30,
  refMax: 300,
  descMin: 20,
  descMax: 3000,
  linksMax: 2000,
  workMax: 2000,
  files: 3,
  fileBytes: 5 * 1024 * 1024,
};

export const CLAIM_FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

/** Du lieu khach gui (phan JSON; anh gui kem dang multipart). */
export type ClaimInput = {
  kind: ClaimKind;
  issue: string;
  name: string;
  email: string;
  phone?: string;
  /** Ma don hoac link bai khach dan (chua dang nhap), hoac id don chon tu danh sach (da dang nhap). */
  orderRef?: string;
  description: string;
  /** Chi loai copyright. */
  links?: string;
  work?: string;
  role?: string;
  /** Da tick: dong y xu ly du lieu; copyright them 2 cam ket. */
  consent: boolean;
  truthful?: boolean;
  takedown?: boolean;
};
