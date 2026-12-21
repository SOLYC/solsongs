// Bao cao bai hat vi pham (mockup mockups/bao-cao-vi-pham.html): danh sach dung chung cho web va worker.

export type ReportReason = 'abuse' | 'harass' | 'identity' | 'sexual' | 'scam' | 'copyright' | 'other';

export const REPORT_REASONS: {key: ReportReason; label: string; hint?: string}[] = [
  {key: 'abuse', label: 'Xúc phạm, thù ghét, bôi nhọ', hint: 'Lời lẽ lăng mạ, phân biệt, nói xấu một người hay một nhóm'},
  {key: 'harass', label: 'Quấy rối hoặc đe doạ một người cụ thể'},
  {key: 'identity', label: 'Dùng tên, hình ảnh, thông tin của tôi khi chưa được phép'},
  {key: 'sexual', label: 'Nội dung tình dục hoặc không phù hợp với trẻ em'},
  {key: 'scam', label: 'Lừa đảo, quảng cáo, spam'},
  {key: 'copyright', label: 'Chép lời hoặc nhạc của tác phẩm khác', hint: 'Nộp hồ sơ bản quyền đầy đủ ở trang Khiếu nại'},
  {key: 'other', label: 'Lý do khác'},
];

export const reportLabel = (k: string) => REPORT_REASONS.find(r => r.key === k)?.label ?? k;

export const REPORT_NOTE_MAX = 1000;
