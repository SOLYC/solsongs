// Doc tep CSV cua VNPAY: npx tsx tools/vnpay_file_test.ts
import {money, readVnpayFile} from '../src/shared/vnpayFile';

let bad = 0, n = 0;
const ok = (c: boolean, name: string, x?: unknown) => { n++; if (!c) bad++, console.log('✗', name, x); };
for (const [a, b] of [['149000', 149000], ['149.000', 149000], ['149,000 VND', 149000], ['149000.00', 149000], ['1.149.000,00', 1149000], ['', 0]] as const) ok(money(a) === b, `tiền ${a}`, money(a));
const a = readVnpayFile('\ufeffBÁO CÁO GIAO DỊCH\r\nSTT,Mã đơn hàng,Số tiền,Trạng thái,Số thẻ\r\n1,SSA1,"149,000",Thành công,9704xxxx\r\n2,SSA2,99000,Không thành công,\r\n3,SSA3,"1,149,000.00",Thành công,\r\n');
ok(JSON.stringify(a) === JSON.stringify({rows: [{ref: 'SSA1', amount: 149000}, {ref: 'SSA3', amount: 1149000}], skipped: 1}), 'tệp có dòng tiêu đề, bỏ dòng hỏng', a);
ok(readVnpayFile('vnp_TxnRef;vnp_Amount\nSSB1;149000').rows[0].amount === 149000, 'cột tiếng Anh, chấm phẩy');
ok((() => { try { readVnpayFile('a,b\n1,2'); return false; } catch { return true; } })(), 'tệp lạ thì báo lỗi');
console.log(`${n - bad}/${n} đạt`);
process.exit(bad ? 1 : 0);
