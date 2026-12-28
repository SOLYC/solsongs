# Gửi email bằng Gmail: hướng dẫn cho người tiếp quản

Cập nhật 2026-12-26. Đọc mục 1 và 2 để hiểu, mục 3 khi có lỗi, mục 4 khi đổi key.

## 1. Gmail dùng để làm gì

Web gửi mọi email bằng **một hộp thư Gmail** qua `smtp.gmail.com:465`, đăng nhập bằng App Password (mật khẩu 16 ký tự Google cấp riêng cho ứng dụng, không phải mật khẩu hộp thư).

| Email | Code | Khi gửi hỏng |
|---|---|---|
| Mã đăng nhập 6 số của khách | `src/worker/auth.ts` | Khách thấy báo lỗi, phải tự bấm lại. **Khách mới không đăng nhập được** |
| "Bài hát đã xong" | `src/worker/pipeline.ts` | Tự thử tối đa 5 lần (cách nhau 30 giây, 1, 2, 4 phút), rồi ghi `failed` và dừng hẳn |
| Video ảnh kỷ niệm | `src/worker/slideshow.ts` | Xem code |
| Khiếu nại, báo cáo vi phạm, dữ liệu cá nhân | `claims.ts`, `reports.ts`, `privacy.ts` | Xem code |
| Email cho nhân viên | `src/worker/admin/` | Xem code |

Phần kết nối Gmail nằm hết trong `src/worker/gmailSmtp.ts`.

## 2. Hai key và nơi lưu

| Key | Là gì |
|---|---|
| `SMTP_GMAIL_USER` | Địa chỉ hộp thư gửi |
| `SMTP_GMAIL_APP_PASSWORD` | App Password **của đúng hộp thư đó**. Có khoảng trắng hay không đều được |

Mỗi nơi lưu một bản riêng, đổi nơi này không đổi nơi kia:

| Nơi chạy | Worker | Lưu ở |
|---|---|---|
| solsong.ai | `songreel-poc` | Secret trên Cloudflare |
| v1.solsong.ai | `songreel-staging` | Secret trên Cloudflare |
| Máy cá nhân | | `.dev.vars` (không commit) |

- Cloudflare **không cho đọc lại** giá trị secret, chỉ xem được tên: `npx wrangler secret list --env=""` (live) hoặc `--env staging` (v1).
- Không dán key vào chat, tài liệu, ảnh chụp hay commit.

## 3. Khi có lỗi

Dấu hiệu: bot báo "Gửi email (Gmail)" đỏ, hoặc khách thấy "Hệ thống gửi email đang gặp sự cố".

**Bước 1. Xem còn lỗi không.** Mở `/admin`, phần hệ thống, dòng "Gửi email (Gmail)". Web tự đăng nhập thử 15 phút một lần và sau mỗi lần đổi key hoặc deploy, không gửi thư nào; bot đọc kết quả đó 30 phút một lần. Vừa đổi key thì chờ khoảng 2 phút rồi hãy kết luận.

**Bước 2. Lấy lý do Google đưa ra.** Từ 2026-12-26 lỗi ghi kèm lời của Google, đã bỏ địa chỉ email. Xem ở một trong các chỗ:

- Tin của bot: `mã Google 5.7.8`.
- Log Cloudflare của worker: tìm `gmail login check failed` hoặc `login code mail failed`. Xem trực tiếp:

```bash
npx wrangler tail songreel-poc --search "mail"
```

- Cột `email_error` của đơn (chỉ đọc):

```bash
npx wrangler d1 execute songreel --remote --command "SELECT id, email_status, email_attempts, email_error FROM orders WHERE email_status = 'failed'"
```

**Bước 3. Tra bảng.**

| Lỗi | Nghĩa thường gặp | Việc cần làm |
|---|---|---|
| `(535) 5.7.8` | Email và App Password không khớp, hoặc App Password đã bị thu hồi | Làm bước 4 |
| `(534) 5.7.9` | Google đòi App Password, đang dùng mật khẩu thường | Tạo App Password (mục 4) |
| `(534) 5.7.14` | Google đòi chủ hộp thư đăng nhập trên trình duyệt | Chủ hộp thư đăng nhập và xem https://myaccount.google.com/notifications |
| `(454) 4.7.0` | Đăng nhập quá nhiều lần | Chờ, không thử dồn dập |
| `(550) 5.4.5` | Hết lượt gửi trong ngày của Gmail | Chờ hết hạn mức. Lưu ý: khách sẽ thấy câu "Kiểm tra lại địa chỉ" dù địa chỉ đúng |
| `SMTP server closed the connection`, quá 20 giây | Lỗi mạng | Chờ lần kiểm tra sau |

**Bước 4. Thử key trước khi kết luận key hỏng.** Với `v1`, lệnh dưới ghi đè ngay nếu key tốt. Với `live`, nó hỏi thêm một lần, nên muốn **chỉ thử, không đổi** thì chạy bản `live` và ở câu hỏi cuối bấm Enter thay vì gõ `live`:

```bash
npm run key -- SMTP_GMAIL_APP_PASSWORD live
```

- Báo "đăng nhập Gmail được" mà web vẫn lỗi: nghi `SMTP_GMAIL_USER` trên web khác email vừa gõ. Đặt lại cả hai (mục 4).
- Báo từ chối: App Password hỏng, tạo cái mới.

## 4. Đổi App Password hoặc đổi hộp thư

1. Chủ hộp thư bật xác minh 2 bước, rồi tạo App Password tại https://myaccount.google.com/apppasswords. **Chưa xoá cái cũ.** Đổi mật khẩu hộp thư cũng làm mất hiệu lực các App Password.
2. Đặt key mới. Lệnh hỏi email để thử nhưng **chỉ lưu mật khẩu, không lưu email**:

```bash
npm run key -- SMTP_GMAIL_APP_PASSWORD v1
npm run key -- SMTP_GMAIL_APP_PASSWORD live
```

3. Nếu đổi sang hộp thư khác, đặt thêm email ngay sau đó:

```bash
npx wrangler secret put SMTP_GMAIL_USER --env staging
npx wrangler secret put SMTP_GMAIL_USER --env=""
```

4. Chờ 2 phút, xem bot báo tốt. Rồi vào web bấm "Nhận mã đăng nhập" bằng email của mình để chắc thư tới nơi.
5. Cả live, v1 và `.dev.vars` đều dùng key mới rồi mới xoá App Password cũ.

Đổi key có hiệu lực ngay, không cần deploy lại. Đặt lại đúng giá trị đang có thì Cloudflare có thể không tạo phiên bản mới.

## 5. Gửi lại thư bị thiếu

Sửa Gmail xong, đơn đang `failed` **không tự gửi lại**. Vào `/admin`, mở đơn, bấm gửi lại email giao (cần quyền O09, đơn phải có email đã xác minh, mỗi đơn cách nhau 10 phút, có ghi nhật ký). Chỉ làm trên solsong.ai, trang quản trị ở v1 không gửi thư cho khách. Không sửa thẳng database.

## 6. Khi sửa code

- Lỗi SMTP phải giữ dạng `SMTP rejected command (535) …`. Phần `(535)` được `health.ts`, `auth.ts` và `src/watchdog/alert.ts` dùng để nhận diện.
- Không ghi email khách hay key vào log.
- Test, không gửi thư thật: `node tools/watchdog_test.mjs`, `node tools/admin_test.mjs`.
- Máy cá nhân không cần Gmail để đăng nhập: đặt `DEV_LOGIN_CODES=1` thì mã hiện thẳng trên màn hình. Không bật trên web.

## 7. Sự cố 22 đến 26/12/2026

| Lúc (giờ VN) | Việc |
|---|---|
| 22 đến 23/12 | solsong.ai bị 535. Hai đơn `60bddce47533`, `030fa1b90e0a` hết 5 lượt thử |
| 24/12 10:08 | Đặt lại cả hai key, gửi được trở lại |
| 25/12 19:25 | Bot bắt đầu theo dõi live, báo 535 ngay lần đầu |
| 26/12 07:03 | Bài hát thử trên live gửi được email |
| 26/12 08:15 | Có người đăng nhập trên live bằng mã gửi qua email |
| 26/12 09:05 | Đặt lại App Password trên live |
| 26/12 09:07 | Bot vẫn báo 535 |
| 26/12 khoảng 09:54 | Live đăng nhập được 6 lần liền. v1 cũng tốt |
| 26/12 10:00 | Bot vẫn báo 535, mã Google 5.7.8 |

**Lần 26/12 nhiều khả năng là bot báo nhầm:** web vẫn gửi được thư trong lúc bot báo đỏ. Nghi Google từ chối riêng nơi bot chạy, chưa chứng minh được. Từ bản sửa sau đó, web tự thử đăng nhập trong cron và bot chỉ đọc kết quả.

Đã loại trừ: Google không chặn Cloudflare nói chung (cùng tài khoản đăng nhập được từ mạng Cloudflare). Nếu lỗi lại, làm từ mục 3 bước 2 để lấy mã của Google trước khi đổi key.

Còn lại tới lúc viết: hai đơn trên chưa được gửi lại thư.

## Ảnh bìa và chân thư

- Ảnh bìa trong email dùng link ký riêng (`mailCoverUrl` trong `src/worker/mediaSig.ts`), không hết hạn, chỉ mở được đúng ảnh đó. Link trần `/api/media/cover/...` trả 403.
- Đoạn chữ hay logo nằm **dưới** khung email không có trong mẫu của app: khả năng cao do Google Workspace tự chèn. Kiểm tra ở Admin console > Apps > Google Workspace > Gmail > Compliance > Append footer.
