// Vi sao email "bai hat da xong" chua toi khach. Loi goc cua Gmail co the kem dia chi khach: chi tra ra cau da phan nhom.
import type {Badge, MailIssue} from '../../shared/admin';
import {mailboxOk, reason} from '../health';
import type {Env, OrderRow} from '../pipeline';

type Row = {stage: string; email_status: string; email_error: string | null};
/** Dieu kien SQL cua don chua gui duoc email, ke ca don dang tu gui lai sau khi loi. Bo don do cua bot. */
export const MAIL_STUCK = `(o.stage = 'ready' AND (o.email_status IN ('failed','unconfigured') OR (o.email_status IN ('pending','sending') AND o.email_error IS NOT NULL)) AND COALESCE(o.owner_email, '') NOT LIKE '%@solsong.invalid')`;
const stuck = (r: Row) => r.stage === 'ready' && (['failed', 'unconfigured'].includes(r.email_status) || (['pending', 'sending'].includes(r.email_status) && !!r.email_error));

const OURS = 'Hộp thư gửi của Solsong, không phải địa chỉ của khách';
/** `short` cho danh sach, `why` cho chi tiet. */
function explain(r: Row): {short: string; why: string; fault: string} {
  const e = r.email_error ?? '';
  const same = (s: string, fault: string) => ({short: s, why: s, fault});
  if (r.email_status === 'unconfigured' || /chưa được cấu hình/.test(e)) return same('Chưa cấu hình hộp thư gửi', OURS);
  if (/\(53[458]\)/.test(e)) return {short: 'Gmail từ chối đăng nhập', why: /\(535\)/.test(e) ? reason(new Error(e)) : 'Gmail từ chối đăng nhập, kiểm tra App Password', fault: OURS};
  if (/\b[45]\.4\.5\b|quota|limit exceeded/i.test(e)) return same('Hộp thư gửi hết lượt trong ngày', OURS);
  if (/\b5\.[12]\.\d/.test(e)) return same('Địa chỉ của khách không nhận được thư', 'Địa chỉ của khách, gửi lại cũng khó tới');
  if (/closed the connection|network|connect|Invalid SMTP response|timed? ?out|quá \d+ giây/i.test(e)) return same('Mất kết nối tới Gmail', 'Đường gửi qua Gmail, không phải địa chỉ của khách');
  const code = /\((\d{3})\)/.exec(e)?.[1];
  return same(code ? `Gmail không nhận thư (${code})` : 'Lỗi khác', 'Chưa rõ');
}

export const mailNote = (r: Row): string | null => (stuck(r) ? explain(r).short : null);

export async function mailIssue(env: Env, r: Row & Pick<OrderRow, 'email_attempts'>): Promise<MailIssue | null> {
  if (!stuck(r)) return null;
  const {why, fault} = explain(r);
  const ok = await mailboxOk(env);
  const box: Badge = ok === null ? {tone: 'none', text: 'Chưa rõ'} : ok ? {tone: 'ok', text: 'Đang gửi được'} : {tone: 'bad', text: 'Đang lỗi'};
  const n = `${r.email_attempts} lần`;
  return {
    why, fault, box,
    state: r.email_status === 'failed' ? {tone: 'bad', text: 'Gửi lỗi'} : r.email_status === 'unconfigured' ? {tone: 'bad', text: 'Chưa gửi được'} : {tone: 'warn', text: 'Đang thử lại'},
    tried: r.email_status === 'failed' ? `${n}, đã dừng tự gửi lại` : r.email_status === 'unconfigured' ? 'Chưa gửi lần nào, máy tự gửi khi có hộp thư' : `${n}, máy còn tự gửi lại`,
  };
}
