// Khoi Karaoke trong the "Da mo khoa" (mockups/karaoke.html), hien khi da mua karaoke (mockups/karaoke-tra-phi.html), cho ban dang gui di.
// Video karaoke MP4 (nhac nen + loi to mau theo chu), beat WAV, loi co moc LRC/SRT.
import {useEffect, useRef, useState} from 'react';
import {takeLyrics, type OrderView} from '../shared/catalog';
import {getKaraoke, getTiming, type KaraokeView} from './api';
import {recordKaraoke, toLrc, toSrt} from './karaoke';
import {loadImage} from './lyricVideo';
import {saveBlob} from './wav';

const POLL_MS = 3000;
const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim();
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Do dai file nhac (doc metadata, khong tai ca file). */
const durationOf = (url: string) =>
  new Promise<number>((ok, fail) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => ok(a.duration);
    a.onerror = () => fail(new Error('Không đọc được file nhạc'));
    a.src = url;
  });

export function KaraokeBox({order}: {order: OrderView}) {
  const take = order.pick ?? '0';
  const isAcoustic = take === 'acoustic';
  const t = isAcoustic ? order.acoustic?.take : order.takes[Number(take)];
  const label = isAcoustic ? 'Bản acoustic' : `Bản ${Number(take) + 1}`;
  const title = order.title ?? 'Bài hát của bạn';
  const [kv, setKv] = useState<KaraokeView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rec, setRec] = useState<{sec: number; total: number; realtime?: boolean} | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const cancel = useRef<(() => void) | null>(null);

  // Hoi trang thai, dang tach thi hoi lai
  useEffect(() => {
    let stop = false;
    let timer = 0;
    setKv(null);
    const tick = async (retry = false) => {
      try {
        const v = await getKaraoke(order.id, take, retry);
        if (stop) return;
        setKv(v);
        if (v.status === 'preparing' || v.status === 'none' || (v.status === 'ready' && v.timing === 'measuring')) timer = window.setTimeout(() => void tick(), POLL_MS);
      } catch (e) {
        if (!stop) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    void tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [order.id, take]);
  useEffect(() => () => cancel.current?.(), []);

  if (!t) return null;

  const timing = async (dur?: number) => getTiming(order.id, take, dur ?? (await durationOf(t.audioUrl)), takeLyrics(order, take));

  const saveText = async (kind: 'lrc' | 'srt') => {
    setBusy(kind);
    setErr(null);
    try {
      const {lines} = await timing();
      const txt = kind === 'lrc' ? toLrc(lines, title) : toSrt(lines);
      saveBlob(new Blob([txt], {type: 'text/plain;charset=utf-8'}), `${fileName(title)} - karaoke.${kind}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const video = async () => {
    // Tao ngay khi bam (truoc moi await) de trinh duyet cho phat am thanh
    const ac = new AudioContext();
    let handed = false;
    setBusy('video');
    setErr(null);
    setRec({sec: 0, total: 0});
    try {
      const [buf, cover] = await Promise.all([
        // Lay link ky ten moi (link cu co the het han sau 30 phut)
        getKaraoke(order.id, take)
          .then(v => {
            if (!v.beatUrl) throw new Error('Không tải được nhạc nền');
            return fetch(v.beatUrl);
          })
          .then(r => {
            if (!r.ok) throw new Error('Không tải được nhạc nền');
            return r.arrayBuffer();
          })
          .then(b => ac.decodeAudioData(b)),
        t.coverUrl ? loadImage(t.coverUrl).catch(() => null) : Promise.resolve(null),
      ]);
      const {lines} = await timing(buf.duration);
      const sub = `${order.recipient ? `Dành tặng ${order.recipient}` : 'Lời của bạn'}${order.sender ? ` · từ ${order.sender}` : ''}`;
      const r = recordKaraoke(ac, canvas.current!, buf, {title, sub, cover, lines}, (sec, total, realtime) => setRec({sec, total, realtime}));
      handed = true;
      cancel.current = r.cancel;
      const blob = await r.done;
      if (blob) saveBlob(blob, `${fileName(title)} - karaoke.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`);
    } catch (e) {
      setErr(`Không xuất được video: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!handed) void ac.close();
      cancel.current = null;
      setRec(null);
      setBusy(null);
    }
  };

  const pct = rec?.total ? Math.round((rec.sec / rec.total) * 100) : 0;
  const ready = kv?.status === 'ready';
  // Video va file loi can moc tung chu: cho do xong cho khop nhac
  const syncing = kv?.timing === 'measuring';
  return (
    <div className="kara">
      <h4>Karaoke <span className="tag free">{order.karaokeFree ? 'Miễn phí' : 'Đã mua ✓'}</span></h4>
      <p className="which">Cho <b>{label}</b> (bản đang gửi đi)</p>
      {kv?.status === 'failed' ? (
        <div className="prep">
          <div><b>{kv.error ?? 'Chưa tách được nhạc nền.'}</b></div>
          <button className="btn outline sm" onClick={() => {
            setKv(k => ({status: 'preparing', error: null, timing: k?.timing ?? 'measuring'}));
            void getKaraoke(order.id, take, true).then(setKv, e => setErr(String(e)));
          }}>Thử lại</button>
        </div>
      ) : !ready ? (
        <div className="prep" aria-live="polite">
          <span className="spin" aria-hidden="true" />
          <div><b>Đang tách giọng hát khỏi nhạc…</b>Khoảng 1 phút, xong các nút tải sẽ hiện ở đây.</div>
        </div>
      ) : (
        <div className="dl">
          <button className="btn primary sm" disabled={!!busy || syncing} onClick={() => void video()}>
            {busy === 'video' ? 'Đang xuất video…' : '🎤 Video karaoke · MP4'}
          </button>
          <a className="btn outline sm" href={kv?.beatUrl ?? undefined} download={`${fileName(title)} - beat karaoke.wav`}>⬇ Beat · WAV</a>
          <button className="btn outline sm" disabled={!!busy || syncing} onClick={() => void saveText('lrc')}>⬇ Lời · LRC</button>
          <button className="btn outline sm" disabled={!!busy || syncing} onClick={() => void saveText('srt')}>⬇ Phụ đề · SRT</button>
        </div>
      )}
      {ready && syncing && (
        <p className="note" aria-live="polite"><span className="spin" aria-hidden="true" /> Đang khớp lời với giọng hát, khoảng 1 phút nữa là xuất được video và file lời.</p>
      )}
      {ready && kv?.timing === 'estimated' && <p className="note">Chưa khớp được lời với giọng hát của bản này, chữ trong video có thể lệch nhịp một chút.</p>}
      {rec && (
        <div className="rend" aria-live="polite">
          <b>Đang xuất video karaoke… {pct}%</b>
          <small>
            {!rec.total
              ? 'Đang chuẩn bị nhạc nền… Giữ tab này mở cho tới khi xong.'
              : rec.realtime
                ? `Còn khoảng ${mmss(rec.total - rec.sec)}. Giữ tab này mở trên màn hình, chuyển tab khác video sẽ dừng.`
                : `Đang dựng ${mmss(rec.sec)} / ${mmss(rec.total)}. Giữ tab này mở cho tới khi xong.`}
          </small>
          <div className="pbar"><i style={{width: `${pct}%`}} /></div>
          <canvas ref={canvas} className="kara-cv" />
          <button className="btn ghost sm" onClick={() => cancel.current?.()}>Huỷ</button>
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
