// Noi watchdog vao nhom Telegram: thu token, tu tim nhom, gui tin thu, roi moi luu. Token khong hien ra man hinh.
//   npm run telegram
import {spawnSync} from 'node:child_process';
import {COMMANDS, hookSecret, tg} from '../src/watchdog/telegram.ts';
import {asker} from './set_key.mjs';

const HOOK = 'https://solsongs-watchdog.quan-dv.workers.dev/telegram';
const io = asker();
const quit = m => (io.close(), console.error(`\n✗ ${m}`), process.exit(1));

const token = await io.secret('Dán token của bot (lấy từ @BotFather) rồi Enter, token không hiện ra: ');
if (!/^\d+:[\w-]{30,}$/.test(token)) quit('Token không đúng dạng.');
const me = await tg(token, 'getMe', {});
if (!me.ok) quit('Telegram không nhận token này.');
console.log(`✓ Bot @${me.result.username}`);

// Dang dat webhook thi khong doc duoc tin bang getUpdates
await tg(token, 'deleteWebhook', {});
console.log(`\nThêm @${me.result.username} vào nhóm cảnh báo, rồi gõ trong nhóm:  /start@${me.result.username}\nĐang chờ (tối đa 5 phút)...`);
let chat = null;
for (let offset = 0, end = Date.now() + 5 * 60_000; !chat && Date.now() < end; ) {
  const r = await tg(token, 'getUpdates', {offset, timeout: 10, allowed_updates: ['message', 'my_chat_member']});
  if (!r.ok) await new Promise(f => setTimeout(f, 3000));
  for (const u of r.result ?? []) {
    offset = u.update_id + 1;
    const c = (u.message ?? u.my_chat_member)?.chat;
    if (chat || !c || (c.type !== 'group' && c.type !== 'supergroup')) continue;
    // Nhom vua len nhom lon: tin cu mang ma cu, bo qua
    if (u.message?.migrate_to_chat_id || !(await tg(token, 'getChat', {chat_id: c.id})).ok) continue;
    if ((await io.ask(`Thấy nhóm "${c.title}". Đúng nhóm này? (c/k): `)).trim().toLowerCase().startsWith('c')) chat = c;
  }
}
if (!chat) quit('Chưa thấy nhóm nào. Chạy lại lệnh rồi gõ /start trong nhóm.');
if (!(await tg(token, 'sendMessage', {chat_id: chat.id, text: '👋 Watchdog Solsong đã nối vào nhóm này.\nGõ /tinhtrang, /sodu hoặc /kiemtra để hỏi.'})).ok) quit('Bot không nhắn được vào nhóm.');
io.close();

const r = spawnSync('npx', ['wrangler', 'secret', 'bulk', '--config', 'wrangler.watchdog.jsonc'], {input: JSON.stringify({TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: String(chat.id)}), shell: true, stdio: ['pipe', 'inherit', 'inherit']});
if (r.status !== 0) quit('Cloudflare chưa lưu được, xem lỗi ở trên.');
const hook = await tg(token, 'setWebhook', {url: HOOK, secret_token: await hookSecret(token), allowed_updates: ['message', 'callback_query'], drop_pending_updates: true});
await tg(token, 'setMyCommands', {commands: COMMANDS, scope: {type: 'chat', chat_id: chat.id}});
console.log(hook.ok ? '\n✓ Xong. Vào nhóm gõ /tinhtrang để thử.' : '\n✗ Tin báo gửi được, nhưng chưa bật được lệnh trong nhóm. Chạy lại lệnh này.');
