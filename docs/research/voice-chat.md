# Thử giọng cho trợ lý Solsong

Ngày 2027-01-01. Chưa nối vào app. Phương án: `mockups/noi-chuyen-voi-bot.html`. Chạy lại: `tools/bench_voice.ts` (cách dùng ở đầu file). Bản thu và kết quả nằm trong `out/voice/`, không đưa lên git.

**Kết luận tạm: làm được. Một lượt khoảng 4 giây với câu trả lời ngắn và kết nối mở sẵn. Chưa thử với giọng người thật.**

## Nghe (`gpt-transcribe`)

20 câu khách hay nói, 249 tiếng: giá, đơn hàng, tên riêng, kỷ niệm, tiếng miền Trung và miền Nam. Giọng đọc là AI (`marin`, `cedar`), có gợi ý từ khoá (Solsong, tên bài, thể loại).

| Bản thu | Sai | Câu đúng hoàn toàn |
|---|---:|---:|
| cedar, yên tĩnh | 2,8% | 15/20 |
| cedar, có tiếng ồn | 1,2% | 18/20 |
| marin, yên tĩnh | 2,8% | 16/20 |
| marin, có tiếng ồn | 3,6% | 15/20 |

- Bỏ gợi ý thì sai 2,4–5,2%.
- Từ địa phương hay bị đổi: "tui" thành "tôi", "hổng" thành "không", "chộ" thành "chỗ". Có lỗi đổi nghĩa: "gặp nhau" thành "đập nhau", nên kỷ niệm phải cho khách xem lại trước khi viết lời.
- Một phần lỗi có thể do giọng AI đọc sai chứ không phải nghe sai.
- Tiếng ồn là tạp âm đều, nhỏ hơn giọng khoảng 15 dB; chưa có tiếng người khác nói hay nhạc.

## Thời gian chờ

8 câu hỏi mẫu, từ lúc gửi bản thu tới tiếng đầu tiên. Số giữa, trong ngoặc là lâu nhất, tính bằng giây.

| Cách | Nghe | Nghĩ (Terra) | Ra tiếng | Tổng | Câu trả lời |
|---|---:|---:|---:|---:|---:|
| Như bot chữ, mở kết nối sau cùng | 0,9 | 3,0 | 2,0 | 6,0 (6,8) | 242 ký tự, 18 giây |
| Như bot chữ, kết nối mở sẵn | 0,8 | 2,3 | 0,8 | 4,0 (5,4) | 207 ký tự, 13 giây |
| **Trả lời ngắn, kết nối mở sẵn** (16 câu) | 0,7–0,8 | 1,9–2,2 | 0,9–1,0 | **3,7–4,1 (4,4)** | 105 ký tự, 6 giây |

Đo từ máy ở văn phòng, chưa qua Worker. Chưa tính lúc chờ để biết khách đã nói xong (khoảng 0,8 giây) và tải bản thu bằng mạng di động, nên khách sẽ thấy khoảng 5 giây.

## Đọc (`gpt-realtime-2.1-mini`)

- 4 giọng (`marin`, `cedar`, `coral`, `sage`), 6 câu mỗi giọng, $0.0035 mỗi câu. Nghe lại bằng `gpt-transcribe`: nội dung giữ nguyên, trừ mã giao dịch và ngày hay bị lệch. Không rõ lỗi do đọc hay do nghe.
- OpenAI ghi model này có thể không đọc đúng từng chữ. Vì vậy câu nói không có mã, giờ, ngày; các thứ đó nằm trên thẻ.
- Giọng có lơ lớ không thì phải nghe bằng tai, máy không chấm được.
- Google Chirp 3 HD chưa thử, chưa có tài khoản. Chỉ cần tới nếu giọng OpenAI không đạt.
- `gpt-4o-mini-tts` và `tts-1` tắt ngày 2027-01-06, không dùng.

## Chi phí

10 lượt, câu trả lời ngắn: nghe $0.0075 + nghĩ $0.011 + đọc $0.035 = khoảng $0.054, tức 1.400₫ (1 USD = 26.000₫). Tiền nghe tính 10 giây mỗi lượt. Tiền nghĩ lấy từ `support-bot.md`.

## Còn phải làm

- Thu giọng người thật đủ ba miền, có người lớn tuổi, có chỗ ồn: `npx tsx tools/bench_voice.ts record`, rồi `hear <tên>`.
- Chọn giọng đọc bằng tai.
- Thử micro trong Zalo, Facebook và Safari trên điện thoại thật.
- Chạy lại 42 câu của `bench_support.ts` với luật trả lời ngắn trước khi nối vào app.
