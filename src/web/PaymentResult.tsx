import {useEffect, useState} from 'react';
import {getPaymentResult, type PaymentResultView} from './api';
import {StudioShell} from './StudioShell';

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const POLL_MS = 3000;
const MAX_POLLS = 40;

/** yyyyMMddHHmmss (gio VN) -> dd/MM/yyyy HH:mm:ss */
const fmtPayDate = (s: string | null) =>
  s && /^\d{14}$/.test(s) ? `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)} ${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}` : null;
const fmtTime = (ms: number | null) => (ms ? new Date(ms).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour12: false}) : null);

/**
 * Man hinh ket qua thanh toan cho khach sau khi VNPAY chuyen ve (Return URL).
 * Trang thai lay tu may chu (da xac nhan qua IPN), khong tin tham so tren URL.
 */
export function PaymentResult({paymentId, onOpenOrder, onHome, onAlbum, onBackToAlbum}: {
  paymentId: string;
  onOpenOrder: (orderId: string) => void;
  onHome: () => void;
  onAlbum: () => void;
  /** Giao dich mo tu trang Album: xong thi quay lai album dung bai do, khong dung o man nay. */
  onBackToAlbum?: (orderId: string, paid: boolean) => void;
}) {
  const [r, setR] = useState<PaymentResultView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    const load = () =>
      getPaymentResult(paymentId)
        .then(v => {
          if (stop) return;
          if (v.status === 'PAID' && onBackToAlbum) return onBackToAlbum(v.orderId, true);
          setR(v);
          // IPN co the den sau Return URL vai giay: dang cho thi hoi lai
          if (['PENDING', 'CREATED'].includes(v.status) && ++polls < MAX_POLLS) timer = setTimeout(load, POLL_MS);
        })
        .catch(e => !stop && setError(e instanceof Error ? e.message : String(e)));
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [paymentId]);

  const kind = !r ? 'loading' : r.status === 'PAID' ? 'ok' : ['PENDING', 'CREATED'].includes(r.status) ? 'wait' : 'fail';
  const title = {loading: 'Đang kiểm tra kết quả thanh toán…', ok: 'Thanh toán thành công', wait: 'Đang chờ xác nhận thanh toán', fail: 'Thanh toán không thành công'}[kind];
  const icon = {loading: '…', ok: '✓', wait: '⏳', fail: '✕'}[kind];
  const color = {loading: '#7a7f8f', ok: '#1f9d55', wait: '#d98a00', fail: '#d64545'}[kind];

  const rows: [string, string | null][] = r
    ? [
        ['Mã giao dịch (TxnRef)', r.txnRef],
        ['Số tiền', vnd(r.amountVnd)],
        ['Nội dung', r.items.map(i => i.title).join(', ') + (r.songTitle ? ` · “${r.songTitle}”` : '')],
        ['Mã giao dịch VNPAY', r.transactionNo],
        ['Ngân hàng', r.bankCode],
        ['Thời gian', fmtPayDate(r.payDate) ?? fmtTime(r.paidAt ?? r.createdAt)],
        ['Kết quả', r.responseText ?? (kind === 'wait' ? 'Chưa nhận được kết quả từ VNPAY' : null)],
      ]
    : [];

  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum}>
      <section className="step on" style={{maxWidth: 560, margin: '36px auto', padding: '0 16px'}}>
        <div className="paywall pay-result" data-result={kind} style={{background: '#fbf6ee', color: '#1b1d28', textAlign: 'center'}}>
          <div
            aria-hidden="true"
            style={{width: 64, height: 64, margin: '4px auto 12px', borderRadius: '50%', background: color, color: '#fff', fontSize: 32, lineHeight: '64px', fontWeight: 700}}>
            {icon}
          </div>
          <p className="pk dark">CỔNG THANH TOÁN VNPAY</p>
          <h3 role="status">{title}</h3>
          {kind === 'ok' && <p className="note">Cảm ơn bạn! Bài hát đã được mở khoá, bạn có thể nghe trọn bài và chia sẻ ngay.</p>}
          {kind === 'fail' && <p className="note">Bạn chưa bị trừ tiền cho giao dịch này. Bạn có thể thanh toán lại bất cứ lúc nào.</p>}
          {kind === 'wait' && <p className="note">Trang sẽ tự cập nhật khi VNPAY gửi kết quả, vui lòng không đóng trình duyệt.</p>}
          {error && <p className="err" role="alert">{error}</p>}
          {r && (
            <table style={{width: '100%', margin: '16px 0 4px', borderCollapse: 'collapse', textAlign: 'left', fontSize: 14.5}}>
              <tbody>
                {rows
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <tr key={k} style={{borderTop: '1px solid #eadfcf'}}>
                      <td style={{padding: '9px 8px 9px 0', color: '#7a7f8f', whiteSpace: 'nowrap', verticalAlign: 'top'}}>{k}</td>
                      <td style={{padding: '9px 0', fontWeight: 600, wordBreak: 'break-all'}}>{v}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
          {r && (
            <div style={{display: 'grid', gap: 10, marginTop: 14}}>
              <button className="btn primary big wide" onClick={() => (onBackToAlbum ? onBackToAlbum(r.orderId, false) : onOpenOrder(r.orderId))}>
                {onBackToAlbum ? 'Quay lại album' : kind === 'ok' ? '🎧 Nghe bài hát của bạn' : kind === 'fail' ? 'Thanh toán lại' : 'Xem đơn hàng'}
              </button>
              <button className="btn ghost sm" onClick={onHome}>Về trang chủ</button>
            </div>
          )}
        </div>
      </section>
    </StudioShell>
  );
}
