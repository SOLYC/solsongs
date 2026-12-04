// Trang "Bai hat cua ban": danh sach cac bai da tao tren trinh duyet nay (moi nhat truoc).
// Mockup: mockups/my-songs.html. Bam 1 bai thi mo man ket qua (hoac man cho neu dang tao).
import {useEffect, useState} from 'react';
import type {OrderView} from '../shared/catalog';
import {getOrder} from './api';
import {StudioShell} from './StudioShell';

type Item = {id: string; o: OrderView | null};

const dateOf = (ms: number) => {
  const d = new Date(ms);
  if (Date.now() - ms < 10 * 60_000) return 'vừa xong';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

function stateOf(o: OrderView): {label: string; cls: string} {
  if (o.status === 'failed') return {label: 'Chưa tạo được', cls: 'err'};
  if (o.status === 'running') return {label: o.stage === 'producer' || o.stage === 'qc' ? 'Đang thu âm…' : 'Đang viết lời…', cls: 'run'};
  if (o.unlocked) return {label: 'Đã mở khoá', cls: 'ok'};
  return {label: 'Nghe thử 40s', cls: ''};
}

/** Bia cua ban gui di (hoac ban 1 khi chua mo khoa). */
function coverOf(o: OrderView): string | null {
  if (o.status !== 'ready' || !o.takes.length) return null;
  if (o.pick === 'acoustic' && o.acoustic?.take) return o.acoustic.take.coverUrl;
  const n = Math.min(Number(o.pick ?? o.chosen ?? 0) || 0, o.takes.length - 1);
  return o.takes[n].coverUrl;
}

export function MySongs({orderIds, onOpen, onNew, onHome, onAlbum}: {
  orderIds: string[];
  onOpen: (id: string) => void;
  onNew: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      const list = await Promise.all(orderIds.map(async id => ({id, o: await getOrder(id).catch(() => null)})));
      if (stop) return;
      setItems(list);
      // Con bai dang tao: hoi lai sau it giay de cap nhat trang thai
      if (list.some(x => x.o?.status === 'running')) window.setTimeout(load, 5000);
    };
    void load();
    return () => {
      stop = true;
    };
  }, [orderIds.join(',')]);

  // Bai khong con tren server (link cu) thi bo qua
  const shown = (items ?? []).filter((x): x is {id: string; o: OrderView} => !!x.o);
  const newest = orderIds[0];

  return (
    <StudioShell onHome={onHome} tab="song" onAlbum={onAlbum}>
      <section className="step on songs-page">
        <div className="mv-intro">
          <div>
            <p className="eyebrow">BÀI HÁT CỦA BẠN</p>
            <h1>Những bài bạn đã tạo</h1>
            <p className="songs-sub">Bấm vào một bài để nghe lại, mở khoá, gửi link hoặc làm video.</p>
          </div>
        </div>
        <section className="card songs-card" aria-label="Danh sách bài hát">
          <div className="songs-head">
            <b>{items ? `${shown.length} bài` : 'Đang tải…'}</b>
            <button className="btn primary sm" onClick={onNew}>+ Tạo bài mới</button>
          </div>
          {items && !shown.length && <p className="songs-empty">Bạn chưa tạo bài nào trên trình duyệt này.</p>}
          <div className="songs-list">
            {shown.map(({id, o}) => {
              const st = stateOf(o);
              const cover = coverOf(o);
              return (
                <button key={id} className={id === newest && o.status === 'running' ? 'song-row new' : 'song-row'} onClick={() => onOpen(id)}>
                  {cover ? (
                    <img className="cov" src={cover} alt="" loading="lazy" />
                  ) : (
                    <span className="cov wait" aria-hidden="true">{o.status === 'failed' ? '!' : '♪'}</span>
                  )}
                  <span className="txt">
                    <b>{o.title ?? `Bài hát cho ${o.recipient}`}</b>
                    <small>
                      Tặng {o.recipient}
                      {o.occasion ? ` · ${o.occasion}` : ''} · {dateOf(o.createdAt)}
                    </small>
                  </span>
                  <span className={`chip ${st.cls}`}>{st.label}</span>
                  <span className="go" aria-hidden="true">›</span>
                </button>
              );
            })}
          </div>
          <p className="songs-note">Danh sách lưu trên trình duyệt này. Mở bằng máy hoặc trình duyệt khác sẽ không thấy.</p>
        </section>
      </section>
    </StudioShell>
  );
}
