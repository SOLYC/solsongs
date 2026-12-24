import type {BoardItem, BoardState, SystemView} from '../../shared/health';
import {readBoard} from '../../shared/health';
import type {Me, Tone} from '../../shared/admin';
import {BotSettings} from './BotSettings';
import {ago, B, Card, Empty, Err, go, Loading, Seg, type useLoad, when} from './ui';

const LOOK: Record<BoardState, {tone: Tone; text: string}> = {
  ok: {tone: 'ok', text: 'Tốt'}, warn: {tone: 'warn', text: 'Để ý'}, bad: {tone: 'bad', text: 'Lỗi'}, retry: {tone: 'none', text: 'Đang thử lại'}, wait: {tone: 'none', text: 'Chưa chạy'},
};
const DOT = {bad: 'err', warn: 'staff', ok: 'pay', info: 'sys'};
const past = (t: number) => (Date.now() - t < 60_000 ? 'vừa xong' : `${ago(t).replace('′', ' phút')} trước`);

function Row({i, lost}: {i: BoardItem; lost: boolean}) {
  const note = [i.note, i.since && `từ ${when(i.since)}`, i.by && `${i.by} đang xử lý`].filter(Boolean).join(' · ');
  return (
    <tr className={lost ? '' : i.state}>
      <td>{lost ? <B b={{tone: 'none', text: 'Chưa rõ'}} /> : <B b={LOOK[i.state]} />}</td>
      <td>{i.label}{note && <div className="nt">{note}</div>}</td>
      <td title={i.at ? when(i.at) : undefined}>{i.at ? past(i.at) : '—'}</td>
    </tr>
  );
}

type Load = ReturnType<typeof useLoad<SystemView>>;
export function System({me, load, tab}: {me: Me; load: Load; tab: string}) {
  const bot = tab === 'bot';
  return (
    <>
      <div className="tabs"><Seg value={bot ? 'bot' : 'now'} items={[['now', 'Tình trạng'], ['bot', 'Cài đặt bot']]} onPick={k => go(k === 'bot' ? 'system/bot' : 'system')} /></div>
      {!bot || !load.data ? <Status load={load} /> : <BotSettings me={me} bot={load.data.board?.bot} />}
    </>
  );
}

function Status({load}: {load: Load}) {
  if (!load.data) return <Loading error={load.error} reload={load.reload} />;
  const b = load.data.board;
  if (!b) return <Card><Empty>Chưa có hệ thống tự kiểm tra nào theo dõi bản này.</Empty></Card>;
  const {lost, bad, warn} = readBoard(b);
  const top = lost ? [] : [...bad, ...warn];
  return (
    <>
      <Err text={load.error} />
      <div className="card">
        <div className="sum">
          {lost ? <><B b={{tone: 'none', text: 'Mất tín hiệu'}} /><b>Không có kết quả mới từ {when(b.at)}</b></>
            : !top.length ? <><B b={LOOK.ok} /><b>Mọi thứ đang chạy</b></>
            : <>{!!bad.length && <B b={{tone: 'bad', text: `${bad.length} lỗi`}} />}{!!warn.length && <B b={{tone: 'warn', text: `${warn.length} cần để ý`}} />}<b>{bad.length === 1 ? `${bad[0].label} đang lỗi` : bad.length ? 'Nhiều mục đang lỗi' : 'Vẫn chạy, có mục cần để ý'}</b></>}
          <span className="upd">Kiểm tra lần cuối {past(b.at)}</span>
        </div>
        {lost && <div className="note">Kết quả bên dưới là của lần cuối, có thể không còn đúng.</div>}
      </div>
      <div className="card"><div className="tw"><table className="tbl sys">
        <thead><tr><th>Trạng thái</th><th>Mục</th><th>Kiểm tra lúc</th></tr></thead>
        <tbody>
          {!!top.length && <tr className="grp"><td colSpan={3}>Đang có vấn đề</td></tr>}
          {top.map(i => <Row key={i.key} i={i} lost={lost} />)}
          {b.groups.map(g => {
            const rest = g.items.filter(i => !top.includes(i));
            return !!rest.length && [<tr key={g.name} className="grp"><td colSpan={3}>{g.name} · {g.every}</td></tr>, ...rest.map(i => <Row key={i.key} i={i} lost={lost} />)];
          })}
        </tbody>
      </table></div></div>
      <Card title="Diễn biến" src="30 ngày gần nhất.">
        {!b.events.length && <Empty>Chưa có gì.</Empty>}
        <ul className="tl">
          {b.events.map((e, i) => <li key={i}><span className="tm">{when(e.at)}</span><span className={`dot ${DOT[e.tone]}`} /><span>{e.title}{e.note && <div className="who">{e.note}</div>}</span></li>)}
        </ul>
      </Card>
    </>
  );
}
