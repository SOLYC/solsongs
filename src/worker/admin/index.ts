// API /api/admin/*. Moi route sau buoc dang nhap deu qua phien nhan vien; tung API tu kiem quyen bang need().
import {Hono} from 'hono';
import {isRole, permsOf, ROLES, type Me} from '../../shared/admin';
import type {SystemView} from '../../shared/health';
import {type BotView, MSG_KINDS, parseSettings, type WatchSettings} from '../../shared/watchSettings';
import {askBotTest, lastBotTest, loadBoard, loadBot, saveBot} from '../health';
import type {Env} from '../pipeline';
import {logoutStaff, mockPerson, mockStaffLogin, requestStaffCode, sessionStaff, startStaffLogin, verifyStaffCode, verifyStaffTotp} from './auth';
import {assignClaim, claimPerf, claimAction, claimDetail, claimFile, listClaims, takeClaim} from './claims';
import {accessEmail, accessRequired, mockLogin} from './access';
import {AdminError, audit, auditStmt, body, maskEmail, need, type Staff, staffSmtp, testRolesOn} from './guard';
import {homeView} from './home';
import {aiView} from './ai';
import {customerDetail, listCustomers, lockCustomer, revealCustomer} from './customers';
import {fileList, makeView, reviewDecide, reviewFile, reviewQueue} from './make';
import {costView, exportStats, moneyView, statsView} from './reports';
import {billsView, monthReport, reconView, runRecon, saveBill} from './bills';
import {budgetView, callsView, saveBudget} from './calls';
import {assignOrder, cancel, giftPack, giftRegen, redoDone, rerun, exportOrders, listOrders, orderDetail, resendEmail, revealOrder} from './orders';
import {listTrash, restore, songAudio, songCover, songVideo, trashOrders} from './trash';
import {confirmRefund, createRefund, decideRefund, editRefund, payView, queryDr, sendRefund} from './payments';
import {auditLog, createApproval, decideApproval, handleAlert, listAlerts, listApprovals, listStaff, privacyQueue, songReports, staffAction} from './staff';

export const admin = new Hono<{Bindings: Env; Variables: {staff: Staff; accessEmail: string | null; mailSet: boolean}}>();

admin.onError((e, c) => {
  if (e instanceof AdminError) return c.json({error: e.message}, e.status);
  console.error('admin_api_failed', c.req.path, e instanceof Error ? e.message : String(e));
  return c.json({error: 'Có lỗi ở máy chủ, chưa làm được. Thử lại sau ít phút.'}, 500);
});
admin.use('*', async (c, next) => {
  // Dong khi thieu cau hinh: ngoai may dev (APP_ENV=local), thieu ADMIN_SECRET manh hoac hop thu gui ma thi khong mo bat ky API admin nao
  if (accessRequired(c.env) && (!c.env.ADMIN_SECRET || c.env.ADMIN_SECRET.length < 32 || !staffSmtp(c.env) || !c.env.CF_ACCESS_TEAM_DOMAIN || !c.env.CF_ACCESS_AUD)) {
    console.error('admin_closed_misconfigured', c.env.APP_ENV);
    return c.json({error: 'Trang quản trị chưa được cấu hình đủ nên đang đóng.'}, 503);
  }
  // Cloudflare Access: tu kiem JWT, khong tin header nao khac
  if (accessRequired(c.env)) {
    const who = await accessEmail(c.env, c.req.header('Cf-Access-Jwt-Assertion'));
    if (!who) {
      await auditStmt(c.env, null, {perm: 'ACCESS', action: `${c.req.method} ${c.req.path}`, ok: false, reason: 'Thiếu hoặc sai JWT Cloudflare Access'}).run().catch(() => {});
      return c.json({error: 'Bạn cần đăng nhập qua cổng Cloudflare Access của Solsong trước.'}, 403);
    }
    c.set('accessEmail', who);
  } else c.set('accessEmail', null);
  c.set('mailSet', !!staffSmtp(c.env));
  // Gia lap thi ai cung vao duoc: cat hop thu (khong gui duoc email that nao tu day)
  if (mockLogin(c.env)) c.env = {...c.env, SMTP_GMAIL_USER: undefined, SMTP_GMAIL_APP_PASSWORD: undefined};
  // solsong.ai va v1.solsong.ai cung "site" nen SameSite khong du: header rieng buoc trinh duyet hoi truoc (preflight), va se bi chan
  if (c.req.method !== 'GET' && c.req.header('X-Admin') !== '1') return c.json({error: 'Yêu cầu không hợp lệ.'}, 403);
  await next();
  // ...va che moi email that trong du lieu tra ve, tru tai khoan thu
  if (mockLogin(c.env) && c.res.headers.get('Content-Type')?.includes('application/json')) {
    const text = (await c.res.text()).replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, e => (e.endsWith('@thu.invalid') ? e : maskEmail(e)));
    c.res = new Response(text, c.res);
  }
  c.header('Cache-Control', 'private, no-store');
});

admin.post('/login/start', startStaffLogin);
admin.post('/login/mock', async c => {
  const b = await body(c);
  return mockStaffLogin(c, b.role, b.person);
});
admin.post('/login/code', requestStaffCode);
admin.post('/login/verify', verifyStaffCode);
admin.post('/login/totp', verifyStaffTotp);
admin.post('/logout', logoutStaff);

admin.use('*', async (c, next) => {
  const s = await sessionStaff(c);
  if (!s) return c.json({error: 'Phiên đã hết hạn, hãy đăng nhập lại.', login: true}, 401);
  const who = c.get('accessEmail');
  if (who !== null && who !== s.email.toLowerCase()) {
    await auditStmt(c.env, s, {perm: 'ACCESS', action: `${c.req.method} ${c.req.path}`, ok: false, reason: 'Email Access khác nhân viên của phiên'}).run();
    return c.json({error: 'Phiên này không thuộc tài khoản bạn đã xác minh. Hãy đăng nhập lại.', login: true}, 401);
  }
  c.set('staff', s);
  await next();
});

admin.get('/me', c => {
  const s = c.get('staff');
  return c.json({id: s.id, name: s.name, email: s.email, role: s.role, perms: permsOf(s.role), delegations: s.delegations, env: new URL(c.env.APP_BASE_URL ?? 'http://local').hostname, sandbox: c.env.VNPAY_ENV !== 'production', canSwitchRole: !!s.tester} satisfies Me);
});
// Ban thu v1: tester doi vai tro de thu tung ban lam viec. Ban chinh: 404.
admin.post('/me/role', async c => {
  const s = c.get('staff');
  if (!testRolesOn(c.env) || !s.tester) return c.json({error: 'Không tìm thấy.'}, 404);
  const role = (await body(c)).role;
  if (!isRole(role)) throw new AdminError('Vai trò không hợp lệ.');
  if (mockLogin(c.env)) return mockStaffLogin(c, role, mockPerson(s.id));
  await audit(c, {perm: 'TEST', action: `Đổi vai trò thử: ${s.role} → ${role} (${ROLES[role].label})`, target: s.id});
  await c.env.DB.prepare("UPDATE staff SET role = ? WHERE id = ? AND tester = 1 AND status = 'active'").bind(role, s.id).run();
  return c.json({ok: true});
});
admin.get('/home', homeView);
admin.get('/system', async c => {
  await need(c, 'R02', 'Xem tình trạng hệ thống');
  return c.json({board: await loadBoard(c.env)} satisfies SystemView);
});
/** Doi gi, cho nhat ky: "remindBad 6 → 3, chuông Lỗi bật → tắt". */
function changes(a: WatchSettings, b: WatchSettings): string {
  const v = (x: unknown) => (typeof x === 'boolean' ? (x ? 'bật' : 'tắt') : String(x));
  const NAME: Record<Exclude<keyof WatchSettings, 'send' | 'loud'>, string> = {
    remindBad: 'nhắc lỗi (giờ)', remindWarn: 'nhắc cần để ý (giờ)', pulse: 'tin định kỳ (giờ)', daily: 'bản tin', dailyAt: 'giờ bản tin', quiet: 'giờ yên', quietFrom: 'giờ yên từ', quietTo: 'giờ yên đến',
    walletLow: 'ví cần để ý ($)', walletEmpty: 'ví báo lỗi ($)', budget: 'ngân sách AI ($)', probe: 'bài thử', probeAt: 'giờ bài thử',
  };
  const out: string[] = [];
  for (const {key, label} of MSG_KINDS) for (const [f, name] of [['send', 'gửi'], ['loud', 'chuông']] as const) if (a[f][key] !== b[f][key]) out.push(`${name} “${label}” ${v(b[f][key])}`);
  for (const k of Object.keys(NAME) as (keyof typeof NAME)[]) if (a[k] !== b[k]) out.push(`${NAME[k]} ${v(a[k])} → ${v(b[k])}`);
  return out.join(', ');
}
admin.get('/system/bot', async c => {
  await need(c, 'R02', 'Xem cài đặt bot');
  return c.json((await loadBot(c.env, mockLogin(c.env))) satisfies BotView);
});
admin.put('/system/bot', async c => {
  await need(c, 'R03', 'Đổi cài đặt bot');
  const settings = parseSettings(await body(c));
  if (typeof settings === 'string') throw new AdminError(settings);
  // Dang nhap gia lap thi ai cung vao duoc: chi luu de xem thu
  const demo = mockLogin(c.env);
  const what = changes((await loadBot(c.env, demo)).settings, settings);
  await audit(c, {perm: 'R03', action: 'Đổi cài đặt bot', reason: what || 'không đổi gì'});
  const view: BotView = {settings, saved: {by: c.get('staff').name, at: Date.now()}, ...(demo ? {demo} : {})};
  await saveBot(c.env, view);
  return c.json(view);
});
admin.post('/system/bot/test', async c => {
  await need(c, 'R03', 'Gửi tin thử');
  if (mockLogin(c.env)) return c.json({ok: true});
  if (Date.now() - ((await lastBotTest(c.env))?.at ?? 0) < 60_000) throw new AdminError('Vừa gửi một tin thử, chờ 1 phút rồi gửi lại.', 429);
  await audit(c, {perm: 'R03', action: 'Gửi tin thử vào nhóm Telegram'});
  await askBotTest(c.env, c.get('staff').name);
  return c.json({ok: true});
});

admin.get('/orders', listOrders);
admin.get('/orders/export', exportOrders);
admin.get('/orders/:id', orderDetail);
admin.post('/orders/:id/assign', assignOrder);
admin.post('/orders/:id/resend', resendEmail);
admin.post('/orders/:id/reveal', revealOrder);
admin.post('/orders/:id/rerun', rerun);
admin.post('/orders/:id/gift', giftRegen);
admin.post('/orders/:id/gift-pack', giftPack);
admin.post('/orders/:id/cancel', cancel);
admin.post('/orders/:id/redo-done', redoDone);
admin.get('/orders/:id/cover', songCover);
admin.get('/orders/:id/audio/:n', songAudio);
admin.get('/orders/:id/clip/:kind', songVideo);
admin.get('/trash', listTrash);
admin.post('/trash', trashOrders);
admin.post('/trash/:id/restore', restore);

// POST de email khach khong nam trong duong dan va log
admin.post('/customers/search', listCustomers);
admin.get('/customers/:ref', customerDetail);
admin.post('/customers/:ref/reveal', revealCustomer);
admin.post('/customers/:ref/lock', lockCustomer);

admin.get('/make', makeView);
admin.get('/review', reviewQueue);
admin.get('/review/:id/video', reviewFile);
admin.post('/review/:id', reviewDecide);
admin.get('/files', fileList);

admin.get('/money', moneyView);
admin.get('/stats', statsView);
admin.get('/stats/export', exportStats);
admin.get('/costs', costView);
admin.get('/ai', aiView);
admin.get('/calls', callsView);
admin.get('/budget', budgetView);
admin.put('/budget', saveBudget);
admin.get('/bills', billsView);
admin.put('/bills', saveBill);
admin.get('/bills/report', monthReport);
admin.get('/recon', reconView);
admin.post('/recon', runRecon);

admin.get('/pay', payView);
admin.post('/pay/:ref/query', queryDr);
admin.post('/refunds', createRefund);
admin.put('/refunds/:id', editRefund);
admin.post('/refunds/:id/decide', decideRefund);
admin.post('/refunds/:id/send', sendRefund);
admin.post('/refunds/:id/confirm', confirmRefund);

admin.get('/claims', listClaims);
admin.get('/claims/perf', claimPerf);
admin.get('/claims/:id', claimDetail);
admin.get('/claims/:id/files/:n', claimFile);
admin.post('/claims/:id/take', takeClaim);
admin.post('/claims/:id/assign', assignClaim);
admin.post('/claims/:id/act', claimAction);

admin.get('/reports', songReports);
admin.get('/privacy', privacyQueue);

admin.get('/staff', listStaff);
admin.post('/staff/:id', staffAction);
admin.get('/approvals', listApprovals);
admin.post('/approvals', createApproval);
admin.post('/approvals/:id/decide', decideApproval);
admin.get('/audit', auditLog);
admin.get('/alerts', listAlerts);
admin.post('/alerts/:id', handleAlert);
