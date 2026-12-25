import type {Me, Perm} from '../../shared/admin';
import {can} from './ui';

/** Mot man; duong dan #key giu nguyen nhu truoc khi gom nhom de moi link cu van mo dung. */
export type Leaf = {key: string; label: string; any: Perm[]};
export type Section = {key: string; label: string; leaves: Leaf[]};
export const SECTIONS: Section[] = [
  {key: 'home', label: 'Tổng quan', leaves: [{key: 'home', label: 'Tổng quan', any: ['R01']}]},
  {key: 'users', label: 'Người dùng', leaves: [{key: 'users', label: 'Khách hàng', any: ['U01']}, {key: 'staff', label: 'Nhân sự nội bộ', any: ['A01']}, {key: 'privacy', label: 'Dữ liệu cá nhân', any: ['C06']}]},
  {key: 'orders', label: 'Đơn hàng', leaves: [{key: 'orders', label: 'Đơn hàng', any: ['O02']}, {key: 'trash', label: 'Đã xoá', any: ['O11']}]},
  {key: 'make', label: 'Sản xuất bài hát & video', leaves: [{key: 'make', label: 'Đang sản xuất', any: ['M01']}, {key: 'review', label: 'Kiểm duyệt', any: ['M02']}, {key: 'files', label: 'Phiên bản và tệp', any: ['M01']}]},
  {key: 'cs', label: 'Chăm sóc khách hàng', leaves: [{key: 'claims', label: 'Yêu cầu hỗ trợ', any: ['C01', 'C05']}, {key: 'reports', label: 'Báo cáo bài hát', any: ['C08']}, {key: 'perf', label: 'Hiệu suất', any: ['C10']}]},
  {key: 'money', label: 'Tài chính & chi phí', leaves: [{key: 'money', label: 'Kết quả', any: ['F08']}, {key: 'pay', label: 'Giao dịch và hoàn tiền', any: ['F02']}, {key: 'bills', label: 'Chi phí', any: ['F08']}, {key: 'recon', label: 'Đối soát', any: ['F02']}]},
  {key: 'ai', label: 'AI & API', leaves: [{key: 'ai', label: 'Nhà cung cấp và key', any: ['R04']}, {key: 'costs', label: 'Chi phí từng đơn', any: ['R06']}, {key: 'calls', label: 'Lượt gọi và lỗi', any: ['R04']}, {key: 'budget', label: 'Ngân sách', any: ['R04']}, {key: 'system', label: 'Tình trạng hệ thống', any: ['R02']}]},
  {key: 'stats', label: 'Báo cáo & phân tích', leaves: [{key: 'stats', label: 'Báo cáo', any: ['R05']}]},
  {key: 'sec', label: 'Bảo mật & kiểm soát', leaves: [{key: 'rights', label: 'Vai trò và quyền', any: ['A05']}, {key: 'approvals', label: 'Duyệt hai người', any: ['A02', 'A03']}, {key: 'audit', label: 'Nhật ký', any: ['A05']}, {key: 'alerts', label: 'Bất thường', any: ['A05']}]},
  {key: 'cfg', label: 'Cấu hình hệ thống', leaves: [{key: 'bot', label: 'Bot Telegram', any: ['R03']}]},
];
export const number = (s: Section) => String(SECTIONS.indexOf(s) + 1).padStart(2, '0');
export const mySections = (me: Me) => SECTIONS.map(s => ({s, leaves: s.leaves.filter(l => l.any.some(p => can(me, p)))})).filter(x => x.leaves.length);
