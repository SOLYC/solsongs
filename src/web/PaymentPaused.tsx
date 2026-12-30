import {useEffect, useRef} from 'react';

/** Cua so hien khi khach bam mua luc dang tam dung thanh toan (PAYMENT_PAUSED). */
export function PaymentPaused({onClose}: {onClose: () => void}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    button.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    // .studio boc ngoai de CSS checkout-* (scoped .studio) ap dung; cua so la position: fixed nen khung cao 0
    <div className="studio" style={{minHeight: 0}}>
      <div className="checkout-backdrop" role="dialog" aria-modal="true" aria-labelledby="pay-paused-title" onClick={onClose}>
        <div className="checkout-modal" onClick={e => e.stopPropagation()}>
          <h3 id="pay-paused-title" style={{margin: '0 0 8px'}}>Đang cập nhật tính năng thanh toán</h3>
          <p style={{margin: '0 0 18px'}}>Hiện tại bạn chỉ có thể nghe thử bài hát. Bạn quay lại thanh toán sau nhé.</p>
          <button ref={button} className="btn primary big wide" onClick={onClose}>Đã hiểu</button>
        </div>
      </div>
    </div>
  );
}
