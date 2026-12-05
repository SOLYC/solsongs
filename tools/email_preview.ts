// Ve email "bai hat da xong" tu 1 don that (JSON cua GET /api/orders/:id) ra file HTML de xem thu.
// npx tsx tools/email_preview.ts <order.json> <out.html>
import {readFileSync, writeFileSync} from 'node:fs';
import {songReadyEmail} from '../src/worker/email';

const [src, out] = process.argv.slice(2);
const mail = songReadyEmail(JSON.parse(readFileSync(src, 'utf8')), 'https://v1.solsong.ai');
writeFileSync(out, mail.html);
console.log(JSON.stringify({subject: mail.subject, preheader: mail.preheader}));
console.log(mail.text);
