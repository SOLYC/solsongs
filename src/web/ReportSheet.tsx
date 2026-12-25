// Bao cao bai hat vi pham tu trang nguoi nhan (/s, /a). Mockup: mockups/bao-cao-vi-pham.html
import {useRef, useState} from 'react';
import {REPORT_NOTE_MAX, REPORT_REASONS, type ReportReason} from '../shared/reports';
import {sendReport} from './api';
import {Turnstile, type TurnstileHandle} from './Turnstile';

type Song = {share: string; title: string};

/** Dong nho "⚑ Bao cao bai hat nay" + bang chon ly do. Album truyen nhieu bai: chon bai trong bang. */
export function ReportLink({songs, current = 0}: {songs: Song[]; current?: number}) {
  const [open, setOpen] = useState(false);
  if (!songs.length) return null;
  return (
    <>
      <div>
        <button type="button" className="rp-link" onClick={() => setOpen(true)}>
          ⚑ Báo cáo bài hát này
        </button>
      </div>
      {open && <ReportSheet songs={songs} initial={Math.min(current, songs.length - 1)} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportSheet({songs, initial, onClose}: {songs: Song[]; initial: number; onClose: () => void}) {
  const [idx, setIdx] = useState(initial);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const human = useRef<TurnstileHandle>(null);

  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const token = (await human.current?.take()) ?? '';
      await sendReport({share: songs[idx].share, reason, note: note.trim(), email: email.trim()}, token);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa gửi được báo cáo, bạn thử lại sau ít phút nhé.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rp-dim" role="dialog" aria-modal="true" aria-label="Báo cáo bài hát" onClick={e => e.target === e.currentTarget && !busy && onClose()}>
      <div className="rp-sheet">
        <div className="grab" />
        {done ? (
          <>
            <div className="rp-done">
              <div className="ico">✓</div>
              <h3>Cảm ơn bạn đã báo cáo</h3>
              <p>Chúng tôi sẽ xem bài này trong vòng 24 giờ. Nếu bài vi phạm, link sẽ bị gỡ.{email.trim() ? ' Bạn sẽ nhận kết quả xử lý qua email.' : ''}</p>
            </div>
            <div className="row">
              <button type="button" className="b-pri" onClick={onClose}>Đóng</button>
            </div>
          </>
        ) : (
          <>
            <h3>Báo cáo bài hát</h3>
            {songs.length > 1 ? (
              <>
                <label className="l" htmlFor="rp_song">Bài nào?</label>
                <select id="rp_song" value={idx} onChange={e => setIdx(Number(e.target.value))}>
                  {songs.map((s, i) => <option key={s.share} value={i}>{s.title}</option>)}
                </select>
                <p className="sub" style={{marginTop: 10}}>Bài này có vấn đề gì?</p>
              </>
            ) : (
              <p className="sub">"{songs[0].title}" · Bài này có vấn đề gì?</p>
            )}
            {REPORT_REASONS.map(r => (
              <label key={r.key} className={reason === r.key ? 'rpo on' : 'rpo'}>
                <input type="radio" name="rp_reason" checked={reason === r.key} onChange={() => setReason(r.key)} />
                {r.label}
                {r.key === 'copyright' ? (
                  <small>Nộp hồ sơ bản quyền đầy đủ ở trang <a href="/khieu-nai" target="_blank" rel="noopener">Khiếu nại</a></small>
                ) : r.hint ? <small>{r.hint}</small> : null}
              </label>
            ))}
            <label className="l" htmlFor="rp_note">Ghi thêm <span>(không bắt buộc)</span></label>
            <textarea id="rp_note" maxLength={REPORT_NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} placeholder="Ví dụ: đoạn điệp khúc nhắc tên tôi kèm lời xúc phạm" />
            <label className="l" htmlFor="rp_email">Email để chúng tôi hồi âm <span>(không bắt buộc)</span></label>
            <input id="rp_email" className="t" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="ban@email.com" autoComplete="email" />
            <Turnstile ref={human} action="report-song" />
            <p className="fine">Báo cáo được gửi kín, người tạo bài không biết ai báo. Xem <a href="/chinh-sach/dieu-kien-dich-vu" target="_blank" rel="noopener">Điều kiện sử dụng</a>.</p>
            {error && <p className="err" role="alert">{error}</p>}
            <div className="row">
              <button type="button" className="b-ghost" disabled={busy} onClick={onClose}>Huỷ</button>
              <button type="button" className="b-pri" disabled={!reason || busy} onClick={() => void submit()}>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
