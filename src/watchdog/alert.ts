// Noi dung tin bao loi: nguyen nhan, khach bi anh huong gi, can lam gi. Chi dung ten muc va ly do da rut gon, khong co du lieu cua khach.
export type Fault = {key: string; label: string; note: string; soft: boolean; since: number};
export type Link = {text: string; url: string};
export type Site = {/** Ten dung trong lenh doi key: v1 | live. */ id: string; name: string; origin: string};
/** So don luc bao; null = khong doc duoc hoac khong lien quan. */
export type Orders = {running: number; failed: number} | null;

type Todo = {text: string; link?: Link};
type Rule = {
  /** Mot cau cho dong dau, viet tiep sau "ten trang: ". */
  head: string;
  /** Khach bi anh huong the nao. */
  hit: string;
  todo: (note: string, site: Site) => Todo;
};

const EMPTY = /hết tiền/;
const BAD_KEY = /chưa đặt|\(401\)|\(535\)|khoá .* sai|token Modal sai/;
const TOPUP_OPENAI: Link = {text: 'Nạp OpenAI', url: 'https://platform.openai.com/settings/organization/billing/'};
const TOPUP_RH: Link = {text: 'Mở RunningHub', url: 'https://www.runninghub.ai'};
const newKey = (name: string, site: Site): Todo => ({text: `Đổi key: npm run key -- ${name} ${site.id}`});
const trouble = (): Todo => ({text: 'Gõ /donloi để xem từng đơn và lý do'});
const cloudflare: Todo = {text: 'Xem Cloudflare có sự cố không', link: {text: 'Tình trạng Cloudflare', url: 'https://www.cloudflarestatus.com'}};
const release: Todo = {text: 'Xem bản vừa lên (gõ /banmoi), cần thì quay về bản trước'};
const modal = (head: string, hit: string): Rule => ({
  head, hit,
  todo: n => (BAD_KEY.test(n) ? {text: 'Đặt lại địa chỉ và token Modal cho web'} : {text: 'Mở Modal xem app còn chạy không', link: {text: 'Mở Modal', url: 'https://modal.com/apps'}}),
});

/** Xep theo muc nang: loi dung truoc quyet dinh dong dau cua tin. */
const RULES: Record<string, Rule> = {
  home: {head: 'khách không vào được trang', hit: 'Khách không mở được web, mọi thứ trên web đều dừng', todo: n => (n.includes('trang trắng') ? release : cloudflare)},
  db: {head: 'database không trả lời', hit: 'Đăng nhập, tạo bài, thanh toán: không chạy', todo: () => cloudflare},
  rpc: {head: 'web không trả lời kiểm tra', hit: 'Chưa rõ, nhiều khả năng khách cũng gặp lỗi', todo: () => release},
  login: {head: 'khách không đăng nhập được', hit: 'Khách không đăng nhập được', todo: () => release},
  turnstile: {head: 'khách không đăng nhập được', hit: 'Bước chống bot chặn khách đăng nhập', todo: (n, s) => (BAD_KEY.test(n) ? newKey('TURNSTILE_SECRET', s) : cloudflare)},
  'rh-llm': {
    head: 'khách không tạo được bài mới', hit: 'Bài mới cần AI viết lời: không chạy',
    todo: (n, s) => (EMPTY.test(n) ? {text: 'Nạp ví RunningHub', link: TOPUP_RH} : BAD_KEY.test(n) ? newKey('RUNNINGHUB_API_KEY', s) : {text: 'Nhắn RunningHub sửa cổng LLM'}),
  },
  openai: {
    head: 'khách không tạo được bài mới', hit: 'Bài mới cần AI viết lời: không chạy',
    todo: (n, s) => (EMPTY.test(n) ? {text: 'Nạp ví OpenAI (có tiền là tạo bài lại được ngay)', link: TOPUP_OPENAI} : BAD_KEY.test(n) ? newKey('OPENAI_API_KEY', s)
      : {text: 'Xem OpenAI có sự cố không, thường tự hết sau ít phút', link: {text: 'Tình trạng OpenAI', url: 'https://status.openai.com'}}),
  },
  wallet: {
    head: 'ví RunningHub sắp cạn', hit: 'Quay video: sắp hoặc đã dừng. Ví cạn hẳn thì tạo bài hát cũng dừng',
    todo: (n, s) => (BAD_KEY.test(n) ? newKey('RUNNINGHUB_API_KEY', s) : n.startsWith('còn') || EMPTY.test(n) ? {text: 'Nạp ví RunningHub', link: TOPUP_RH} : {text: 'Xem RunningHub có vào được không', link: TOPUP_RH}),
  },
  'openai-wallet': {head: 'ví OpenAI sắp cạn', hit: 'Hết tiền thì bài mới tự chuyển sang RunningHub, chậm hơn', todo: () => ({text: 'Nạp ví OpenAI, rồi gõ /napopenai kèm số tiền vừa nạp', link: TOPUP_OPENAI})},
  pay: {head: 'khách không thanh toán được', hit: 'Khách không mua được bài', todo: () => ({text: 'Xem cấu hình cổng thanh toán và bản vừa lên (gõ /banmoi)'})},
  vnpay: {head: 'cổng VNPAY không mở được', hit: 'Khách bấm trả tiền có thể không vào được trang VNPAY', todo: () => ({text: 'Mở thử trang thanh toán, vẫn không vào được thì gọi VNPAY'})},
  'pay-lost': {head: 'khách đã trả tiền mà chưa mở được bài', hit: 'Khách của các giao dịch này đã mất tiền, chưa có hàng', todo: (_, s) => ({text: 'Đối chiếu trên cổng VNPAY rồi xử lý từng giao dịch', link: {text: 'Mở Thanh toán', url: `${s.origin}/admin#pay`}})},
  probe: {head: 'bài hát thử không xong', hit: 'Khách tạo bài lúc này có thể gặp lỗi giống vậy', todo: () => ({text: 'Xem mục nào khác đang lỗi (gõ /tinhtrang)'})},
  failed: {head: 'có đơn tạo bài hỏng', hit: 'Khách của các đơn này chưa có bài', todo: trouble},
  'sing-failed': {head: 'video bạn hát quay hỏng', hit: 'Khách của các video này chưa có video, bấm thử lại được', todo: n => (EMPTY.test(n) ? {text: 'Nạp ví RunningHub', link: TOPUP_RH} : {text: 'Mở trang Xưởng video xem đoạn nào lỗi'})},
  stuck: {head: 'có đơn chạy mãi chưa xong', hit: 'Khách của các đơn này đang chờ', todo: trouble},
  gmail: {head: 'khách không nhận được email', hit: 'Mã đăng nhập và email báo bài xong: không gửi được', todo: (n, s) => (BAD_KEY.test(n) ? newKey('SMTP_GMAIL_APP_PASSWORD', s) : {text: 'Thử đăng nhập hộp thư gửi xem có bị khoá không'})},
  'mail-stuck': {head: 'có khách chưa nhận được email bài xong', hit: 'Bài đã xong nhưng khách chưa được báo', todo: () => ({text: 'Gửi lại email cho khách chưa nhận được'})},
  budget: {head: 'tiền AI tháng này sắp chạm ngân sách', hit: 'Khách không bị ảnh hưởng, đây là nhắc về chi phí', todo: (_, s) => ({text: 'Xem khoản nào tốn nhất', link: {text: 'Mở Ngân sách', url: `${s.origin}/admin#budget`}})},
  'budget-full': {head: 'tiền AI đã vượt ngân sách tháng', hit: 'Khách không bị ảnh hưởng, app không tự dừng', todo: (_, s) => ({text: 'Xem khoản nào tốn nhất, hoặc nâng ngân sách', link: {text: 'Mở Ngân sách', url: `${s.origin}/admin#budget`}})},
  staff: {head: 'tài khoản nhân viên có dấu hiệu lạ', hit: 'Có thể lộ thông tin khách nếu tài khoản bị người khác dùng', todo: (_, s) => ({text: 'Hỏi lại nhân viên đó, không phải họ thì bấm Khoá phiên', link: {text: 'Mở Bất thường', url: `${s.origin}/admin#alerts`}})},
  listen: {head: 'khách không nghe được bài', hit: 'Trang nghe và link chia sẻ: không chạy', todo: () => release},
  kv: {head: 'kho nhạc và ảnh không trả lời', hit: 'Nghe bài, xem ảnh và video: có thể không chạy', todo: () => cloudflare},
  admin: {head: 'không vào được trang quản trị', hit: 'Khách không bị ảnh hưởng, nhân viên không vào được', todo: () => release},
  'modal-svc': modal('đổi giọng đang hỏng', 'Bài dùng "Giọng của tôi": không chạy'),
  'modal-slides': modal('dựng video ảnh đang hỏng', 'Video ảnh kỷ niệm: không dựng được'),
  'modal-lipsync': modal('ghép video bạn hát đang hỏng', 'Video bạn hát: không ghép được'),
};
const ORDER = Object.keys(RULES);
const ruleKey = (key: string) => (key.startsWith('rpc-') ? 'rpc' : key);
const rank = (f: Fault) => (ORDER.indexOf(ruleKey(f.key)) + 1 || 99);
/** Hai duong AI viet loi: hong ca hai la mot su co. */
export const LLM = ['rh-llm', 'openai'];

/** Ly do gon cho dong nguyen nhan. */
function cause(f: Fault): string {
  const why = f.note.split(',')[0];
  if (f.key === 'openai') return EMPTY.test(why) ? 'Ví OpenAI hết tiền' : `OpenAI: ${why}`;
  if (f.key === 'rh-llm') return EMPTY.test(why) ? 'Ví RunningHub hết tiền' : `RunningHub LLM: ${why}`;
  return f.note ? `${f.label}: ${f.note}` : f.label;
}

const uniq = <T>(l: T[], by: (x: T) => string) => l.filter((x, i) => l.findIndex(y => by(y) === by(x)) === i);
const VN_TIME = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const VN_DAY = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit'});

/** Viec can lam cho cac loi nay, viec giong nhau gop lai. */
export function todos(list: Fault[], site: Site) {
  const l = [...list].sort((a, b) => rank(a) - rank(b)).flatMap(f => RULES[ruleKey(f.key)]?.todo(f.note, site) ?? []);
  // Viec lam duoc ngay (nap tien) len truoc viec phai cho nguoi khac
  const all = uniq(l, x => x.text).sort((a, b) => Number(b.text.startsWith('Nạp')) - Number(a.text.startsWith('Nạp')));
  return {
    lines: all.length > 1 ? all.map((x, i) => `${i + 1}. ${x.text}`) : all.map(x => `• ${x.text}`),
    links: uniq(all.flatMap(x => x.link ?? []), x => x.url),
  };
}

/** Tin do. `fine`: ten cac muc cua khach vua kiem tra va dang dat. `bold`: cac dong in dam. */
export function redAlert(site: Site, list: Fault[], fine: string[], orders: Orders, now: number, span: (ms: number) => string) {
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  // Trang chu sap thi cac trang con sap theo: gop thanh mot dong
  const under = sorted.some(f => f.key === 'home') ? sorted.filter(f => ['login', 'listen', 'pay', 'admin'].includes(f.key)) : [];
  const l = sorted.filter(f => !under.includes(f));
  // Chua dat key OpenAI ma RunningHub van chay thi khach van tao duoc bai
  const onlyKey = l.length > 0 && l.every(f => f.key === 'openai');
  const rules = onlyKey ? [{head: 'AI viết lời không có dự phòng', hit: 'Khách vẫn tạo được bài, nhưng RunningHub hỏng là dừng'}] : uniq(l.flatMap(f => RULES[ruleKey(f.key)] ?? []), r => r.hit);
  const heads = uniq(rules, r => r.head);
  const head = heads[0]?.head ?? 'đang có lỗi';
  const todo = todos(l, site);
  const since = Math.min(...l.map(f => f.since));
  const day = VN_DAY.format(since) === VN_DAY.format(now) ? '' : ` ngày ${VN_DAY.format(since).replace('-', '/')}`;
  const title = `🔴 ${site.name}: ${head}${heads.length > 1 ? ` và ${heads.length - 1} lỗi khác` : ''}`;
  return {
    bold: [title, 'Nguyên nhân', 'Ảnh hưởng', 'Cần làm'],
    links: todo.links,
    text: [
      [title],
      ['Nguyên nhân', ...l.map(f => `• ${cause(f)}`), ...(under.length ? [`• Lỗi theo: ${under.map(f => f.label).join(', ')}`] : [])],
      ['Ảnh hưởng', ...rules.map(r => `• ${r.hit}`), ...(fine.length ? [`• Vẫn chạy: ${fine.join(', ')}`] : []),
        ...(orders ? [`• ${orders.running} đơn đang chạy, ${orders.failed} đơn hỏng trong 1 giờ qua`] : [])],
      ...(todo.lines.length ? [['Cần làm', ...todo.lines]] : []),
      [`Phát hiện lúc ${VN_TIME.format(since)}${day}${now - since >= 60_000 ? `, đã ${span(now - since)}` : ''}`],
    ].map(p => p.join('\n')).join('\n\n'),
  };
}

/** Loi lien quan toi viec tao bai: kem so don dang chay, don hong. */
export const needsOrders = (list: Fault[]) => list.some(f => [...LLM, 'wallet', 'probe', 'failed', 'stuck'].includes(f.key));
