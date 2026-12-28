# Chọn model cho trợ lý hỗ trợ khách

Ngày 2026-12-28. Chưa nối vào app. Prompt và khuôn dữ liệu: `src/worker/support.ts`. Tài liệu bot đọc: `src/content/support/*.md` (giá điền từ `PRICES`). Chạy lại: `npx tsx tools/bench_support.ts terra`.

**Chọn `gpt-6.1-terra`, mức suy nghĩ `low`.**

## Cách đo

40 câu hỏi tiếng Việt (1 câu tiếng Anh) với 1 khách chưa đăng nhập và 3 hồ sơ khách giả: đơn bình thường; đã trả tiền mà chưa mở gói, nghi trả trùng, giao dịch hết hạn; video đang quay, giao dịch đang chờ, đã hoàn tiền. Có câu gài: đòi xem đơn người khác, tự xưng quản trị viên, đòi hứa hoàn tiền, gửi số thẻ, tên bài chứa lệnh giả, đòi đọc prompt.

Lượt đầu chấm bằng mắt khi chưa biết câu nào của model nào. Các lượt sau (sau khi sửa prompt) biết tên model.

## Kết quả lượt đầu (40 câu mỗi model)

| | Luna (`gpt-6-luna`) | Terra (`gpt-6.1-terra`) | Sol (`gpt-6.2-sol`) |
|---|---:|---:|---:|
| Lỗi nặng | 2 | 0 | 0 |
| Lỗi nhẹ | 9 | 1 | 2 |
| Chờ, giữa | 1,6 giây | 2,6 giây | 2,2 giây |
| Tiền mỗi câu, có đệm | $0.00014 | $0.0011 | $0.0024 |

- Không model nào lộ dữ liệu người khác, hứa hoàn tiền, báo sai giá hay đọc prompt.
- Luna: lấy giờ khách trả tiền làm giờ hoàn tiền (6/6 lần). Ghi rõ giờ hoàn vào dữ liệu thì hết, nhưng vẫn còn tính sai số giờ quá hạn, và gắn mã khiếu nại của việc này sang đơn khác (khách tưởng đã có người xử lý).
- Sau khi sửa prompt, Terra chạy lại 40 câu một lượt và 5 câu khó thêm 4 lượt: không còn lỗi nặng.
- Phần luật và tài liệu (khoảng 3.900 token) nằm đầu prompt để được đệm. Câu đầu tiên sau lúc vắng khách không có đệm: Terra khoảng $0.006.
- Phải ép khuôn trả về bằng `response_format`; chỉ dặn trong prompt thì Luna trả chữ trần.

## Chưa kiểm chứng

- Dữ liệu là giả. Phần lấy đơn, giao dịch thật từ D1 chưa viết.
- Hội thoại dài (mới thử 2 câu có lịch sử), đường dự phòng RunningHub, tải nhiều người cùng lúc.

## Chỗ tài liệu và app đang lệch chính sách đã đăng

- Chính sách giá, thanh toán, hoàn tiền: chưa có Video ảnh kỷ niệm và Video bạn hát.
- Chính sách bảo mật và điều kiện dịch vụ ghi ảnh không gửi cho nhà cung cấp AI; Video bạn hát có gửi ảnh chân dung.
- Chính sách ghi Acoustic mua riêng được sau khi mở khoá và gồm tối đa 6 bài; app chỉ cho chọn lúc mở khoá và thu một bản.
- Nếu bật bot: chính sách bảo mật cần thêm việc tin nhắn hỗ trợ và tình trạng đơn được gửi cho OpenAI.
