import {type ReactNode, useState} from 'react';
import type {Me} from '../../shared/admin';
import type {Board} from '../../shared/health';
import {type BotView, MSG_KINDS, PULSE, REMIND_BAD, REMIND_WARN, type WatchSettings} from '../../shared/watchSettings';
import {api, B, can, Card, Err, Loading, useAction, useLoad, when} from './ui';

const every = (h: number) => (h === 0 ? 'Không nhắc' : h % 24 ? `${h} giờ` : `${h / 24} ngày`);
const HOURS = [...Array(24).keys()];
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

function Line({t, s, children, wrap}: {t: string; s: string; children: ReactNode; wrap?: boolean}) {
  return <div className={`set${wrap ? '' : ' one'}`}><div><div className="t">{t}</div><div className="s">{s}</div></div><div className="ctl">{children}</div></div>;
}

export function BotSettings({me, bot}: {me: Me; bot: Board['bot']}) {
  const load = useLoad<BotView>('/system/bot');
  const [edit, setEdit] = useState<WatchSettings | null>(null);
  const [asked, setAsked] = useState(false);
  const save = useAction();
  const test = useAction();
  if (!load.data) return <Loading error={load.error} reload={load.reload} />;
  const d = edit ?? load.data.settings;
  const ro = !can(me, 'R03') || save.busy;
  const demo = !!load.data.demo;
  const dirty = !!edit && JSON.stringify(edit) !== JSON.stringify(load.data.settings);
  const set = (p: Partial<WatchSettings>) => setEdit({...d, ...p});

  const sw = (label: string, on: boolean, f: (v: boolean) => void, off = false) => <input type="checkbox" role="switch" className="sw" aria-label={label} checked={on} disabled={ro || off} onChange={e => f(e.target.checked)} />;
  const pick = (label: string, v: number, items: number[], text: (n: number) => string, f: (n: number) => void) => (
    <select aria-label={label} value={v} disabled={ro} onChange={e => f(Number(e.target.value))}>{items.map(n => <option key={n} value={n}>{text(n)}</option>)}</select>
  );
  const usd = (label: string, k: 'walletLow' | 'walletEmpty') => <>$<input type="number" min={0} step={1} aria-label={label} value={Number.isNaN(d[k]) ? '' : d[k]} disabled={ro} onChange={e => set({[k]: e.target.valueAsNumber})} /></>;

  return (
    <>
      {demo && <div className="card"><b>Bản thử</b><div className="s">Đổi ở đây chỉ để xem thử, bot thật trong nhóm Telegram không đổi theo.</div></div>}
      {!can(me, 'R03') && <div className="card"><div className="s">Vai trò của bạn chỉ xem được phần này.</div></div>}
      <Card title="Nhóm Telegram" extra={<B b={!bot ? {tone: 'none', text: 'Chưa nối'} : bot.ok ? {tone: 'ok', text: 'Đã nối'} : {tone: 'bad', text: 'Không gửi được'}} />}>
        <Line wrap t={bot?.group || 'Chưa có nhóm nào'} s={bot ? `Bot @${bot.name}. Đổi nhóm hoặc đổi token thì chạy lệnh npm run telegram.` : 'Chạy lệnh npm run telegram để nối bot vào nhóm.'}>
          {bot?.link && <a className="btn" href={bot.link} target="_blank" rel="noreferrer">Mở nhóm</a>}
          <button className="btn" disabled={ro || !bot || test.busy || asked} onClick={() => void test.run(async () => {
            await api('/system/bot/test', {});
            setAsked(true);
            setTimeout(() => setAsked(false), 60_000);
          })}>Gửi tin thử</button>
        </Line>
        {bot && !bot.link && <div className="note">Muốn có nút mở nhóm: vào nhóm trên Telegram, cho bot làm quản trị viên với quyền mời người dùng. Khoảng 10 phút sau nút tự hiện.</div>}
        {bot?.link?.startsWith('https://t.me/+') && <div className="note">Người chưa ở trong nhóm bấm vào thì phải được quản trị viên nhóm duyệt.</div>}
        {asked && <div className="okmsg" role="status">{demo ? 'Bản thử: không gửi tin nào vào nhóm.' : 'Đã yêu cầu. Tin thử sẽ vào nhóm trong khoảng 1–2 phút.'}</div>}
        <Err text={test.error} />
      </Card>
      <Card title="Tin nào được gửi" src="Tắt chuông thì tin vẫn vào nhóm nhưng im lặng.">
        <div className="tw"><table className="tbl msgs">
          <thead><tr><th>Loại tin</th><th>Gửi</th><th>Chuông</th></tr></thead>
          <tbody>{MSG_KINDS.map(({key, label, hint}) => (
            <tr key={key}><td><b>{label}</b><div className="s">{hint}</div></td>
              <td>{sw(`Gửi: ${label}`, d.send[key], v => set({send: {...d.send, [key]: v}}), key === 'bad')}</td>
              <td>{sw(`Chuông: ${label}`, d.send[key] && d.loud[key], v => set({loud: {...d.loud, [key]: v}}), !d.send[key])}</td></tr>
          ))}</tbody>
        </table></div>
      </Card>
      <Card title="Nhắc lại khi chưa ai nhận" src="Có người bấm “Tôi xử lý” thì bot ngừng nhắc lỗi đó.">
        <Line t="Lỗi" s="Nhắc lại sau mỗi">{pick('Nhắc lại lỗi', d.remindBad, REMIND_BAD, every, n => set({remindBad: n}))}</Line>
        <Line t="Cần để ý" s="Nhắc lại sau mỗi">{pick('Nhắc lại mục cần để ý', d.remindWarn, REMIND_WARN, every, n => set({remindWarn: n}))}</Line>
      </Card>
      <Card title="Tin định kỳ" src="Gửi cả khi không có lỗi, để biết bot vẫn đang chạy. Không kêu chuông.">
        <Line t="Tin tình trạng" s="Gồm mục đang lỗi, số bài và đơn hôm nay, số dư ví.">{pick('Chu kỳ tin tình trạng', d.pulse, PULSE, n => (n ? `Mỗi ${n === 1 ? '' : `${n} `}giờ` : 'Tắt'), n => set({pulse: n}))}</Line>
        <Line t="Bản tin tổng kết ngày" s="Gồm tình trạng, số bài và đơn hôm qua, số dư ví.">{sw('Bản tin tổng kết ngày', d.daily, v => set({daily: v}))}</Line>
        {d.daily && <Line t="Giờ gửi" s="Giờ Việt Nam">{pick('Giờ gửi bản tin', d.dailyAt, HOURS, hour, n => set({dailyAt: n}))}</Line>}
      </Card>
      <Card title="Giờ yên">
        <Line t="Không kêu chuông ban đêm" s="Tin vẫn vào nhóm. Lỗi xảy ra trong giờ này sẽ kêu lại khi hết giờ yên nếu chưa ai nhận.">{sw('Không kêu chuông ban đêm', d.quiet, v => set({quiet: v}))}</Line>
        {d.quiet && <Line wrap t="Khung giờ" s="Giờ Việt Nam">{pick('Giờ yên từ', d.quietFrom, HOURS, hour, n => set({quietFrom: n}))}đến{pick('Giờ yên đến', d.quietTo, HOURS, hour, n => set({quietTo: n}))}</Line>}
      </Card>
      <Card title="Ngưỡng và bài hát thử">
        <Line t="Ví RunningHub cần để ý" s="Khi số dư dưới mức này">{usd('Ví cần để ý, đô la', 'walletLow')}</Line>
        <Line t="Ví RunningHub báo lỗi" s="Khi số dư dưới mức này">{usd('Ví báo lỗi, đô la', 'walletEmpty')}</Line>
        <Line wrap t="Tạo thử một bài mỗi ngày" s="Từ viết lời tới email, khoảng $0,13 mỗi lần.">{d.probe && pick('Giờ tạo bài thử', d.probeAt, HOURS, hour, n => set({probeAt: n}))}{sw('Tạo thử một bài mỗi ngày', d.probe, v => set({probe: v}))}</Line>
      </Card>
      <div className="upd">{load.data.saved ? `Sửa lần cuối: ${load.data.saved.by}, ${when(load.data.saved.at)}. ` : 'Chưa ai sửa, đang dùng cài đặt mặc định. '}{demo ? '' : 'Thay đổi có hiệu lực trong khoảng 1–2 phút.'}</div>
      {(dirty || save.error) && (
        <div className="save"><span>{save.error ? <Err text={save.error} /> : 'Có thay đổi chưa lưu'}</span>
          <button className="btn" disabled={save.busy} onClick={() => { setEdit(null); save.setError(''); }}>Bỏ</button>
          <button className="btn pri" disabled={save.busy} onClick={() => void save.run(async () => {
            load.setData(await api<BotView>('/system/bot', d, 'PUT'));
            setEdit(null);
          })}>{save.busy ? 'Đang lưu…' : 'Lưu'}</button></div>
      )}
    </>
  );
}
