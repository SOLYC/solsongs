// Doc tep giao dich tai tu trang merchant VNPAY (CSV) ngay tren trinh duyet: chi lay ma giao dich va so tien, cot khac bo tai cho.
const REF = /txn_?ref|m[aã] (đơn hàng|tham chiếu|gd merchant|giao dịch merchant)|order ?(id|code)/i;
const AMOUNT = /^"?(vnp_)?amount|số tiền|giá trị (gd|giao dịch)/i;
const STATUS = /trạng thái|kết quả|status/i;
const BAD = /không thành|thất bại|chưa|fail|huỷ|hủy|lỗi|cancel|pending|hoàn/i;

function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted && line[i + 1] === '"' ? (cur += '"', i++) : (quoted = !quoted);
    else if (ch === sep && !quoted) out.push(cur.trim()), (cur = '');
    else cur += ch;
  }
  return [...out, cur.trim()];
}
/** "149.000", "149,000 VND", "149000.00" -> 149000 */
export const money = (v: string) => Number(v.replace(/[^\d.,]/g, '').replace(/[.,]\d{1,2}$/, '').replace(/\D/g, ''));

export function readVnpayFile(text: string): {rows: {ref: string; amount: number}[]; skipped: number} {
  const lines = text.normalize('NFC').replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.trim());
  for (const sep of [',', ';', '\t']) {
    // Tep co the co vai dong tieu de bao cao truoc dong ten cot
    const at = lines.slice(0, 30).findIndex(l => { const c = cells(l, sep); return c.some(x => REF.test(x)) && c.some(x => AMOUNT.test(x)); });
    if (at < 0) continue;
    const head = cells(lines[at], sep);
    const [r, a, s] = [REF, AMOUNT, STATUS].map(re => head.findIndex(x => re.test(x)));
    const rows: {ref: string; amount: number}[] = [];
    let skipped = 0;
    for (const l of lines.slice(at + 1)) {
      const c = cells(l, sep);
      const ref = (c[r] ?? '').replace(/^'/, '');
      const amount = money(c[a] ?? '');
      if (!/^[\w-]{4,60}$/.test(ref) || !(amount > 0) || (s >= 0 && BAD.test(c[s] ?? ''))) skipped++;
      else rows.push({ref, amount});
    }
    return {rows, skipped};
  }
  throw new Error('Không thấy cột mã giao dịch và cột số tiền. Hãy tải tệp dạng CSV từ trang VNPAY; tệp Excel thì lưu lại thành CSV trước.');
}
