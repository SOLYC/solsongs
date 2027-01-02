// Mua va tai ngay trong trang Album (mockups/album-mua-tai.html): cua so chon ban + goi, nho duong ve album sau khi thanh toan.
import {useEffect, useRef, useState} from 'react';
import {PRICES, type OrderView} from '../shared/catalog';
import {MOCK} from './api';

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

/** Giao dich mo tu trang Album: thanh toan xong quay lai album, khong sang trang bai hat. */
const FROM_ALBUM_KEY = 'solsongs_pay_album';
export const markAlbumPayment = (paymentId: string) => {
  try { sessionStorage.setItem(FROM_ALBUM_KEY, paymentId); } catch { /* trinh duyet chan luu: ve trang bai hat nhu cu */ }
};
export const isAlbumPayment = (paymentId: string) => {
  try { return sessionStorage.getItem(FROM_ALBUM_KEY) === paymentId; } catch { return false; }
};

export type AlbumPurchase = {chosen: number; products: ('song' | 'download')[]};

/** Cua so mua 1 bai chua mo khoa: chon ban 1/2, chon co tai ve hay khong. */
export function BuySheet({order, title, download, simulated, busy, error, onListen, onBuy, onClose}: {
  order: OrderView;
  title: string;
  /** Mo tu nut "Tai ve may": chon san muc kem tai ve. */
  download: boolean;
  /** Ban thu: bam la mo khoa, khong tru tien. */
  simulated: boolean;
  busy: boolean;
  error: string | null;
  /** Bat dau nghe thu 1 ban: trinh phat album phai dung. */
  onListen: () => void;
  onBuy: (p: AlbumPurchase) => void;
  onClose: () => void;
}) {
  const [take, setTake] = useState(Math.min(order.chosen ?? 0, order.takes.length - 1));
  const [withDl, setWithDl] = useState(download);
  const [playing, setPlaying] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  const live = useRef({onClose, busy});
  live.current = {onClose, busy};

  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  };
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !live.current.busy) live.current.onClose(); };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      audio.current?.pause();
    };
  }, []);

  /** Bam 1 ban: chon ban do va nghe thu 40 giay; bam lai ban dang phat thi dung. */
  const pick = (i: number) => {
    setTake(i);
    setNote(null);
    const again = playing === i;
    stop();
    if (again) return;
    const src = order.takes[i].previewUrl ?? (MOCK ? order.takes[i].audioUrl : null);
    if (!src) return setNote('Bản nghe thử chưa sẵn sàng. Bạn thử lại sau ít phút nhé.');
    onListen();
    const el = new Audio(src);
    audio.current = el;
    setPlaying(i);
    const end = () => { if (audio.current === el) stop(); };
    el.onended = end;
    el.onerror = () => { if (audio.current === el) { stop(); setNote('Chưa phát được bản này. Bạn thử lại nhé.'); } };
    void el.play().catch(end);
  };

  const total = PRICES.song + (withDl ? PRICES.download : 0);
  const options = [
    {dl: false, name: 'Nghe trọn bài và gửi link', about: 'Cả bài khoảng 2 phút, có link riêng để gửi tặng', price: PRICES.song},
    {dl: true, name: 'Như trên, kèm tải về máy', about: 'Nhạc MP3, WAV kèm lời bài hát và video album', price: PRICES.song + PRICES.download},
  ];
  return (
    <div className="checkout-backdrop al-sheet" role="dialog" aria-modal="true" aria-labelledby="al-buy-title" onClick={() => !busy && onClose()}>
      <div className="checkout-modal" onClick={e => e.stopPropagation()}>
        <div className="checkout-head">
          <div><p className="pk dark" style={{margin: 0}}>MUA BÀI HÁT</p><h3 id="al-buy-title" style={{margin: '4px 0 0'}}>{title}</h3></div>
          <button ref={close} type="button" className="btn ghost sm dark" aria-label="Đóng" disabled={busy} onClick={onClose}>✕</button>
        </div>
        {order.takes.length > 1 && (
          <>
            <p className="al-q">Bạn thích bản nào?</p>
            <div className="al-takes">
              {order.takes.map((_, i) => (
                <button type="button" key={i} className={take === i ? 'on' : ''} aria-pressed={take === i} disabled={busy} onClick={() => pick(i)}>
                  <i aria-hidden="true">{playing === i ? '❚❚' : '▶'}</i>Bản {i + 1}
                </button>
              ))}
            </div>
            {note && <p className="note" role="status">{note}</p>}
          </>
        )}
        <p className="al-q">Bạn muốn mua gì?</p>
        {options.map(o => (
          <button type="button" key={o.price} className={withDl === o.dl ? 'al-opt on' : 'al-opt'} aria-pressed={withDl === o.dl} disabled={busy} onClick={() => setWithDl(o.dl)}>
            <i aria-hidden="true" /><span><b>{o.name}</b><small>{o.about}</small></span><em>{vnd(o.price)}</em>
          </button>
        ))}
        {error && <p className="err" role="alert">{error}</p>}
        <button
          type="button"
          className="btn primary big wide"
          style={{marginTop: 14}}
          disabled={busy}
          onClick={() => {
            stop();
            onBuy({chosen: take, products: withDl ? ['song', 'download'] : ['song']});
          }}>
          {busy ? (simulated ? 'Đang mở khoá…' : 'Đang mở cổng VNPAY…') : `Thanh toán ${vnd(total)}${simulated ? ' (giả lập)' : ''}`}
        </button>
        <p className="note" style={{margin: '10px 0 0', textAlign: 'center'}}>
          {simulated ? 'Bản thử: bấm là mở khoá, không trừ tiền.' : 'Thanh toán qua VNPAY. Xong sẽ quay lại đúng album này.'}
        </p>
      </div>
    </div>
  );
}
