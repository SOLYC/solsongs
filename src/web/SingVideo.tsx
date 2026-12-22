// "Video ban hat" (mua them) trong the "Da mo khoa" (mockups/video-ban-hat.html): chua mua -> dong khoa co gia;
// da mua -> tai anh (B) -> duyet nhan vat, phong thu, doan hat (C) -> dang quay (D) -> video xong (E).
import {useEffect, useMemo, useRef, useState} from 'react';
import type {LyricTiming} from '../shared/album';
import {PRICES, takeLyrics, type OrderView} from '../shared/catalog';
import {CAMERAS, planCuts, planRange, studioLabel, STUDIOS, type SingView} from '../shared/singVideo';
import {getTiming} from './api';
import {deleteSing, drawSinger, getSing, reshootSing, saveSing, sendSingPhoto, shootSing} from './singApi';
import {audioDuration, preparePhoto} from './slidesApi';

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isShooting = (v: SingView) => !!v.shoot && v.shoot.stage !== 'ready' && v.shoot.stage !== 'failed';
const isBusy = (v: SingView) => isShooting(v) || v.sheet?.status === 'drawing';

export function SingVideoBox({order, onBuy}: {order: OrderView; onBuy: () => Promise<void>}) {
  const [buying, setBuying] = useState(false);
  if (order.singPaid) return <Paid order={order} />;
  return (
    <div className="dlbox">
      <img className="sg-demo" src="/studio/demo.jpg" alt="Ví dụ một video do AI tạo: người trong ảnh hát trong phòng thu" loading="lazy" />
      <div className="lock ss-lockrow">
        <div style={{flex: 1}}>
          <b>Video bạn hát</b>
          <small>Tải một ảnh chân dung, Solsong quay video người trong ảnh hát bài này trong phòng thu. Tối đa 2 phút.</small>
        </div>
        <button className="btn primary sm" disabled={buying} onClick={() => { setBuying(true); void onBuy().finally(() => setBuying(false)); }}>
          {buying ? 'Đang xác nhận…' : vnd(PRICES.sing)}
        </button>
      </div>
    </div>
  );
}

type Run = (job: () => Promise<SingView>) => Promise<boolean>;

function Paid({order}: {order: OrderView}) {
  const [view, setView] = useState<SingView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const polling = !!view && isBusy(view);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => getSing(order.id).then(v => {
      if (stop) return;
      setView(v);
      if (isBusy(v)) timer = setTimeout(load, 4000);
    }, e => {
      if (stop) return;
      setErr(msg(e));
      if (polling) timer = setTimeout(load, 10_000);
    });
    void load();
    return () => { stop = true; clearTimeout(timer); };
  }, [order.id, polling]);
  const run: Run = async job => {
    setBusy(true);
    setErr(null);
    try {
      setView(await job());
      return true;
    } catch (e) {
      setErr(msg(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!view) return <div className="dlbox"><h4>Video bạn hát <span className="tag">Đã mua ✓</span></h4><p>{err ?? 'Đang tải…'}</p></div>;
  const p = {order, view, busy, run};
  let body;
  if (view.deleted) body = <div className="ss-card"><h4>Video bạn hát</h4><p className="sub">Ảnh và video đã được xoá.</p></div>;
  else if (isShooting(view)) body = <Shooting view={view} />;
  else if (view.video) body = <Done {...p} />;
  else if (view.sheet && !changing) body = <Approve {...p} onChangePhoto={() => setChanging(true)} />;
  else body = <Photo {...p} onDrawn={() => setChanging(false)} onBack={view.sheet?.status === 'ready' ? () => setChanging(false) : null} />;
  return <div className="dlbox ss-box sg-box">{body}{err && <p className="err sg-err" role="alert">{err}</p>}</div>;
}

function Steps({at}: {at: 0 | 1 | 2}) {
  return (
    <div className="ss-steps">
      {['Ảnh', 'Nhân vật và phòng thu', at === 2 ? 'Đang quay' : 'Video'].map((n, i) => <span key={n} className={i < at ? 'ok' : i === at ? 'on' : undefined}>{i + 1} · {n}{i < at ? ' ✓' : ''}</span>)}
    </div>
  );
}

// ── B. Tai anh ──
function Photo({order, view, busy, run, onDrawn, onBack}: {order: OrderView; view: SingView; busy: boolean; run: Run; onDrawn: () => void; onBack: (() => void) | null}) {
  const input = useRef<HTMLInputElement>(null);
  const [checking, setChecking] = useState(false);
  const [mine, setMine] = useState(false);
  const [adult, setAdult] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setChecking(true);
    // Anh moi co the la nguoi khac: phai xac nhan lai
    setMine(false);
    setAdult(false);
    await run(async () => sendSingPhoto(order.id, (await preparePhoto(f)).blob));
    setChecking(false);
  };
  return (
    <div className="ss-card">
      <Steps at={0} />
      <h3>Ai sẽ hát bài này?</h3>
      <p className="sub">Có thể là bạn, hoặc người bạn muốn tặng.</p>
      <div className="sg-pick">
        {view.photoUrl && <img className="sg-face" src={view.photoUrl} alt="Ảnh bạn đã chọn" />}
        <div className="ss-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!busy) void pick(e.dataTransfer.files[0]); }}>
          <b>{checking ? 'Đang kiểm tra ảnh…' : 'Ảnh rõ mặt, nhìn thẳng'}</b>
          <small>JPG, PNG, WebP hoặc HEIC</small>
          <div className="row"><button className={view.photoUrl ? 'btn outline sm' : 'btn primary sm'} disabled={busy} onClick={() => input.current?.click()}>{view.photoUrl ? 'Đổi ảnh' : 'Chọn ảnh'}</button></div>
          <input ref={input} type="file" accept="image/*" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>
      <ul className="sg-tips"><li>✓ Chỉ một người trong ảnh</li><li>✕ Đeo khẩu trang, kính đen</li><li>✓ Thấy rõ mắt và miệng</li><li>✕ Ảnh mờ, mặt quá nhỏ</li></ul>
      <label className="sg-chk"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} /><span>Người trong ảnh là tôi, hoặc đã đồng ý cho tôi dùng ảnh để tạo video này.</span></label>
      <label className="sg-chk"><input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} /><span>Người trong ảnh đã đủ 18 tuổi, hoặc tôi là cha mẹ hay người giám hộ.</span></label>
      <p className="ss-priv">Ảnh được gửi tới dịch vụ AI để tạo video và chỉ dùng cho việc này. Bạn xoá được ảnh và video bất cứ lúc nào.</p>
      {view.drawsLeft === 0 && <p className="err">Bạn đã dùng hết lượt vẽ nhân vật.</p>}
      <div className="ss-act">
        {onBack && <button className="btn ghost sm dark" disabled={busy} onClick={onBack}>← Quay lại</button>}
        <button className="btn primary" disabled={busy || !view.photoUrl || !mine || !adult || view.drawsLeft === 0}
          onClick={() => void run(() => drawSinger(order.id)).then(ok => ok && onDrawn())}>Tạo nhân vật</button>
      </div>
    </div>
  );
}

// ── C. Duyet nhan vat, phong thu, doan hat ──
function Approve({order, view, busy, run, onChangePhoto}: {order: OrderView; view: SingView; busy: boolean; run: Run; onChangePhoto: () => void}) {
  const pick = order.pick ?? String(order.chosen ?? 0);
  const audioUrl = (pick === 'acoustic' ? order.acoustic?.take?.audioUrl : order.takes[Number(pick)]?.audioUrl) ?? null;
  const [dur, setDur] = useState(0);
  const [timing, setTiming] = useState<LyricTiming | null>(null);
  const [from, setFrom] = useState<number | null>(view.range?.start ?? null);
  const [noAudio, setNoAudio] = useState(false);
  const ready = view.sheet?.status === 'ready';
  useEffect(() => {
    if (!audioUrl) return setNoAudio(true);
    let stop = false;
    audioDuration(audioUrl).then(d => {
      if (stop) return;
      setNoAudio(false);
      setDur(d);
      return getTiming(order.id, pick, d, takeLyrics(order, pick) ?? undefined).then(t => { if (!stop) setTiming(t); });
    }).catch(() => { if (!stop) setNoAudio(true); });
    return () => { stop = true; };
  }, [order.id, pick]);
  const lines = timing?.lines ?? [];
  const range = useMemo(() => (dur && timing ? planRange(lines, dur, from ?? undefined) : null), [dur, timing, from]);
  const cuts = useMemo(() => (range ? planCuts(lines, range.start, range.end) : []), [range]);
  const pct = (t: number) => `${(t / dur) * 100}%`;
  return (
    <div className="ss-card">
      <Steps at={1} />
      <p className="ss-sec" style={{margin: '0 0 6px'}}>Có giống người ấy không?</p>
      {ready && view.sheet?.url ? <img className="sg-sheet" src={view.sheet.url} alt="Nhân vật AI vẽ: chân dung, toàn thân trước và sau" />
        : <div className="sg-sheet wait" aria-live="polite">{view.sheet?.status === 'failed' ? 'Chưa vẽ được nhân vật lần này.' : <><span className="spin" />Đang vẽ nhân vật, khoảng nửa phút…</>}</div>}
      <div className="ss-line">
        <small>Trang phục AI chọn theo dịp tặng</small>
        <button className="btn outline sm" disabled={busy || view.sheet?.status === 'drawing' || view.drawsLeft === 0} onClick={() => void run(() => drawSinger(order.id))}>
          {view.drawsLeft ? `Vẽ lại · còn ${view.drawsLeft} lần` : 'Đã hết lượt vẽ lại'}
        </button>
      </div>

      <p className="ss-sec">Phòng thu</p>
      <div className="sg-locs">
        {STUDIOS.map(k => (
          <button key={k} className={k === view.studio ? 'on' : undefined} aria-pressed={k === view.studio} disabled={busy || view.sheet?.status === 'drawing'} onClick={() => void run(() => saveSing(order.id, {studio: k}))}>
            <img src={`/studio/${k}-s.jpg`} alt="" loading="lazy" />{studioLabel(k)}
          </button>
        ))}
      </div>
      <p className="ss-hint">Chọn sẵn theo dịp tặng của bài. Bấm phòng khác để đổi.</p>

      <p className="ss-sec">Đoạn hát trong video</p>
      {range ? (
        <>
          <div className="sg-range">
            <i style={{left: pct(range.start), width: pct(range.end - range.start)}} />
            {cuts.map(c => <u key={c} style={{left: pct(c)}} />)}
            <input type="range" min={0} max={Math.max(0, dur - 20)} step={0.5} value={range.start} aria-label="Điểm bắt đầu đoạn hát" aria-valuetext={mmss(range.start)} onChange={e => setFrom(Number(e.target.value))} />
          </div>
          <div className="ss-count" style={{marginTop: 6}}><span>{mmss(range.start)} → {mmss(range.end)}</span><span><b>{mmss(range.end - range.start)}</b> trong bài {mmss(dur)}</span></div>
          <p className="ss-hint">Chọn sẵn từ câu hát đầu tiên, tối đa 2 phút. Kéo để đổi chỗ bắt đầu. Vạch đen là chỗ đổi góc máy.</p>
        </>
      ) : <p className="ss-hint">{noAudio ? 'Chưa đọc được file nhạc của bản đang gửi đi.' : 'Đang đọc bài hát…'}</p>}

      {view.shoot?.error && <p className="err sg-err" role="alert">{view.shoot.error}</p>}
      <div className="ss-act">
        <button className="btn ghost sm dark" disabled={busy || view.sheet?.status === 'drawing' || view.drawsLeft === 0} onClick={onChangePhoto}>← Đổi ảnh</button>
        <button className="btn primary" disabled={busy || !ready || !range} onClick={() => range && void run(() => shootSing(order.id, {start: range.start, dur}))}>{view.shoot?.error ? 'Thử lại' : 'Quay video'}</button>
      </div>
    </div>
  );
}

// ── D. Dang quay ──
const STAGES = ['Khớp lời với giọng hát', 'Quay 3 góc máy', 'Ghép với nhạc gốc'];
const CAM_TEXT = {wait: 'Chờ quay', run: 'Đang quay', done: 'Đã quay xong'};
function Shooting({view}: {view: SingView}) {
  const s = view.shoot!;
  const at = s.stage === 'timing' || s.stage === 'prep' ? 0 : s.stage === 'shoot' ? 1 : 2;
  const done = s.cams.filter(c => c === 'done').length;
  return (
    <div className="ss-card">
      <Steps at={2} />
      <div className="ss-wait" style={{marginTop: 0}} aria-live="polite">
        <div className="row"><span className="spin" /><div><b>Đang quay video của bạn…</b><small>Có thể mất 15–40 phút. Bạn cứ đóng trang, xong Solsong gửi email.</small></div></div>
        <div className="ss-prog"><i style={{width: `${at === 0 ? 8 : at === 1 ? 18 + done * 22 : 92}%`}} /></div>
      </div>
      <div className="sg-cams">
        {CAMERAS.map((n, i) => <div key={n}><div className={`c${i}${s.cams[i] === 'done' ? '' : ' dim'}`} style={{backgroundImage: `url(/studio/${view.studio}-s.jpg)`}} /><b>{n}</b><small>{CAM_TEXT[s.cams[i]]}</small></div>)}
      </div>
      <ul className="ss-stages">{STAGES.map((x, i) => <li key={x} className={i < at ? 'ok' : i === at ? 'run' : 'todo'}>{x}</li>)}</ul>
      {s.retrying && <p className="ss-hint">Có góc chưa quay được, Solsong đang tự quay lại. Bạn không mất thêm tiền.</p>}
      {view.video && <p className="ss-meta">Video cũ vẫn được giữ cho tới khi bản mới xong.</p>}
    </div>
  );
}

// ── E. Da xong ──
function Done({order, view, busy, run}: {order: OrderView; view: SingView; busy: boolean; run: Run}) {
  const [ask, setAsk] = useState<'cam' | 'delete' | null>(null);
  const v = view.video!;
  const failed = view.shoot?.error;
  return (
    <div className="ss-res">
      <h4>Video bạn hát <span className="tag">Đã mua ✓</span></h4>
      <div className="ss-video land"><video key={v.url.split('?')[0] + v.size} src={v.url} controls playsInline preload="metadata" /></div>
      <p className="ss-meta" style={{textAlign: 'center'}}>{mmss(v.dur)} · ngang 16:9 · 720p · MP4 {Math.max(1, Math.round(v.size / 1e6))} MB</p>
      <div className="ss-dl">
        <a className="btn primary sm" href={v.downloadUrl} download>⬇ Tải video · MP4</a>
        {(view.reshootsLeft > 0 || failed) && <button className="btn outline sm" disabled={busy} aria-expanded={ask === 'cam'} onClick={() => setAsk(ask === 'cam' ? null : 'cam')}>{failed ? 'Thử quay lại góc máy' : `Quay lại một góc · còn ${view.reshootsLeft} lần`}</button>}
      </div>
      {failed && <p className="err sg-err" role="alert">{failed}</p>}
      {ask === 'cam' && (
        <div className="sg-ask">
          <b>Góc nào chưa ưng?</b>
          <div className="ss-dl">{CAMERAS.map((n, i) => <button key={n} className="btn outline sm" disabled={busy} onClick={() => void run(() => reshootSing(order.id, i))}>{i + 1} · {n}</button>)}</div>
        </div>
      )}
      <div className="ss-line">
        <div><b>Hiện trên trang người nhận</b><small>{view.onShare ? 'Đang bật. Người mở link chia sẻ xem được video này.' : 'Đang tắt. Bạn xem trước rồi hãy bật.'}</small></div>
        <button className={`ss-sw${view.onShare ? '' : ' off'}`} role="switch" aria-checked={view.onShare} aria-label="Hiện trên trang người nhận" disabled={busy} onClick={() => void run(() => saveSing(order.id, {onShare: !view.onShare}))} />
      </div>
      <div className="ss-line"><small>Xoá ảnh và video này</small><button className="btn ghost sm dark" disabled={busy} onClick={() => setAsk('delete')}>Xoá</button></div>
      {ask === 'delete' && (
        <div className="sg-ask" role="alertdialog" aria-label="Xoá ảnh và video">
          <b>Xoá hẳn ảnh, nhân vật và video?</b>
          <p>Không khôi phục được và không quay lại được video khác cho bài này.</p>
          <div className="ss-dl">
            <button className="btn primary sm" disabled={busy} onClick={() => void run(() => deleteSing(order.id))}>Xoá hẳn</button>
            <button className="btn outline sm" onClick={() => setAsk(null)}>Giữ lại</button>
          </div>
        </div>
      )}
    </div>
  );
}
