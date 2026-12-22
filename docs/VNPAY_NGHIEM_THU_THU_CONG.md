# Hướng dẫn hoàn thiện tab "Nghiệm thu thủ công" VNPAY (Phiên kiểm thử #1228, SOLYCTT1)

Môi trường: worker test `songreel-v2-test` (https://songreel-v2-test.quan-dv.workers.dev), cấu hình `wrangler.v2.test.jsonc`, branch `feat/vnpay-merge`.

## 0. Những gì code đã đáp ứng

| Yêu cầu của VNPAY | Cách code xử lý | Nằm ở |
|---|---|---|
| Lỗi ngoại lệ ở IPN URL trả `RspCode = 99` | Middleware bọc `/api/payments/vnpay/ipn`: mọi lỗi/exception/chưa cấu hình → HTTP 200 `{"RspCode":"99","Message":"Unknown error"}` | `src/worker/index.ts` (middleware `app.use('/api/payments/vnpay/*')`) |
| Whitelist IP VNPAY cho IPN | Chỉ nhận IPN từ dải IP VNPAY gửi (sandbox khi `VNPAY_ENV=test`, production khi `VNPAY_ENV=production`); IP lạ → 403 `RspCode 99` | `src/worker/vnpayGuard.ts` |
| Lưu đủ log request từ VNPAY và ngược lại, tối thiểu 2 tháng | Bảng D1 `vnpay_logs`: mọi IPN, Return URL (vào) và QueryDr/Refund (ra), có IP, toàn bộ tham số, HTTP status, nội dung trả về. Không có job xoá → giữ vô thời hạn | `migrations/0013_vnpay_logs.sql` |
| Hiển thị kết quả ở Return URL | Trang kết quả hiện số tiền + **Mã giao dịch (TxnRef)** cho cả thành công và thất bại | `src/web/App.tsx` |

IP lấy từ header `CF-Connecting-IP` do Cloudflare gắn (client không giả mạo được khi chạy trên Cloudflare).

## 1. Đưa bản mới lên worker test

Chạy trong PowerShell ở `D:\song` (cần tài khoản Cloudflare có quyền với account của `wrangler.v2.test.jsonc`):

```powershell
npx wrangler login
npx wrangler d1 migrations apply songreel-v2-test-db --remote -c wrangler.v2.test.jsonc
npm run build
npx wrangler deploy -c wrangler.v2.test.jsonc
```

Secret cần có trên worker test (chỉ nạp 1 lần, nếu chưa có): `VNPAY_HASH_SECRET`. Trên Windows nạp bằng Node để không dính `\r\n` (xem `VNPAY_IMPLEMENTATION_PLAYBOOK.md`, mục lỗi số 1).

`PAYMENT_ENABLED` trong `wrangler.v2.test.jsonc` đã bật `"true"`.

Kiểm tra: mở `https://songreel-v2-test.quan-dv.workers.dev/api/payments/readiness` → phải thấy `"enabled": true`.

> Từ 2026-12-22 trang `?uat=1` (tạo đơn hàng mẫu) đã gỡ khỏi code. Bản đang chạy trên worker test vẫn còn trang này cho tới khi deploy lại; sau đó dùng một đơn thật đã tạo xong để thử thanh toán.

## 2. Mục 1A — TxnRef giao dịch THÀNH CÔNG + ảnh Return URL

1. Mở `https://songreel-v2-test.quan-dv.workers.dev/?uat=1`, nhập mã truy cập test → **Tạo đơn hàng mẫu UAT** (không tốn phí tạo nhạc).
2. Đăng nhập email khi được hỏi, chọn **Thẻ ngân hàng / ATM nội địa qua VNPAY** → Thanh toán.
3. Trên trang VNPAY sandbox chọn ngân hàng **NCB**, nhập thẻ test do VNPAY công bố cho sandbox (trong tài liệu/hướng dẫn của cổng sandbox), OTP test → Thanh toán.
4. VNPAY chuyển về trang Sol Songs: trang hiện **"Đã xác nhận thanh toán … · Mã giao dịch: XXXXX. Sản phẩm đã mở khoá."**
5. Chụp màn hình trang này (thấy rõ thanh địa chỉ và dòng Mã giao dịch) → tải lên ô **Ảnh Return URL Thành công**; dán mã vào ô **TxnRef GD Thành công**.

## 3. Mục 1B — TxnRef giao dịch THẤT BẠI + ảnh Return URL

1. Tạo đơn UAT mới như trên → Thanh toán.
2. Trên trang VNPAY bấm **Hủy thanh toán** (mã 24) hoặc nhập sai OTP quá số lần.
3. Trang Sol Songs hiện **"Thanh toán không thành công (FAILED) · … · Mã giao dịch: XXXXX"**, đơn vẫn khoá.
4. Chụp màn hình → ô **Ảnh Return URL Thất bại**; dán mã vào **TxnRef GD Thất bại**.

## 4. Mục 2 — Kiểm tra nghiệp vụ hệ thống

| Mục | Chọn | Bằng chứng nếu VNPAY hỏi |
|---|---|---|
| Xác nhận xử lý lỗi ngoại lệ ở đầu IPN URL | **Đã xử lý** | Mọi lỗi trả HTTP 200 + `RspCode 99` (mục 0) |
| Trạng thái Whitelist IP | **Đạt** | Danh sách IP trong `src/worker/vnpayGuard.ts`; IP khác nhận 403 |
| Trạng thái Lưu Log | **Đạt** | Bảng `vnpay_logs`, giữ ≥ 2 tháng |

Các mục bên dưới (nếu còn) thường là: kiểm tra chữ ký, kiểm tra số tiền, giao dịch đã xác nhận (RspCode 02), đơn không tồn tại (01): code đều xử lý (RspCode 97 / 04 / 02 / 01).

Bấm **Lưu kết quả QC** → **Xuất báo cáo**.

## 5. Tra log khi VNPAY cần đối soát

```powershell
npx wrangler d1 execute songreel-v2-test-db --remote -c wrangler.v2.test.jsonc --command "SELECT datetime(created_at/1000,'unixepoch','+7 hours') t, direction, endpoint, ip, ip_allowed, http_status, response FROM vnpay_logs WHERE txn_ref = 'MÃ_GIAO_DỊCH' ORDER BY created_at"
```

## 6. Khi lên production

- Đặt `VNPAY_ENV=production` (whitelist tự đổi sang dải IP production) và cấu hình endpoint production trong `src/worker/payment.ts` (hiện chỉ hỗ trợ sandbox).
- Không thêm job dọn bảng `vnpay_logs`; nếu sau này cần dọn, chỉ xoá bản ghi cũ hơn 2 tháng.
