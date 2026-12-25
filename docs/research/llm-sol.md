# Phương án: chuyển toàn bộ LLM sang GPT-6.2 Sol, gọi thẳng OpenAI

Ngày 2026-12-24. **Bước 1 đã code cùng ngày** (`src/worker/llm.ts`); chạy lại bằng đúng cấu hình của app: 8/8 bài đạt ngay lượt đầu, giữa 39 giây, lâu nhất 50 giây, $0.084 mỗi bài. Benchmark Sol tốn $2.51; phần Sonnet khoảng $4 nếu tính theo giá gốc của hãng. Chỉ LLM, không gọi Suno.

## Quyết định cuối: RunningHub saver làm chính, OpenAI dự phòng

Đổi trong ngày 24/12 vì chi phí. Các mục bên dưới viết trước quyết định này, khi còn đề xuất gọi thẳng OpenAI.

| Cách gọi (viết lời `medium`) | LLM mỗi bài | Chờ, giữa | Chờ, lâu nhất | Đạt ngay lượt đầu |
|---|---|---|---|---|
| **RunningHub `gpt-6.2-sol-saver`** (chính) | **$0.015** | 73 giây | 134 giây | 7/8 |
| OpenAI, chế độ nhanh (dự phòng) | $0.084 | 39 giây | 50 giây | 8/8 |

- RunningHub bán Sol thường đúng giá OpenAI ($2 / $10 mỗi 1 triệu token), bản saver $0.7 / $3.5. Số dư ví giảm khớp với giá này.
- Số saver đo qua cổng `llm.runninghub.ai` từ máy cá nhân. Từ app chưa gọi được: cổng `www` trả 502, cổng `llm` chặn Cloudflare. Tới khi RunningHub sửa, mọi bài chạy bằng dự phòng.
- Tài liệu RunningHub đọc được không giải thích bản saver khác gì, ổn định ra sao, giữ dữ liệu thế nào. Vì vậy ảnh khuôn mặt khách vẫn đi OpenAI trước.

## Tóm tắt

- **Chuyển được.** 48/48 bài chạy thử bằng Sol đều qua bộ soát lời, bước phân tích và phối nhạc không hỏng lần nào.
- **Đề xuất cho bước viết lời: mức suy nghĩ `medium`, chạy chế độ nhanh (`service_tier: priority`).** Các bước còn lại để `low`, giá thường.
- Mỗi bài tốn khoảng **$0.09** tiền LLM, chờ khoảng **35 giây** trước khi gửi Suno.
- Đường chính là OpenAI. RunningHub giữ làm dự phòng với **cùng model Sol**, nên lời không đổi chất khi chuyển đường.
- **Đã so với Claude Sonnet 5.5** (đang đặt cho phân tích truyện và phối nhạc): xem mục "So với Claude Sonnet 5.5".

## Đang gọi LLM ở đâu

| Việc | File | Model đang đặt | Dự phòng hiện tại | Sau khi chuyển |
|---|---|---|---|---|
| Phân tích câu chuyện | `director.ts` | Claude Sonnet 5.5 (RunningHub) | Sol (OpenAI) | Sol `low` |
| Viết lời, sửa lời | `pipeline.ts` | Sol (RunningHub) | Sol (OpenAI) `low` | Sol `medium`, nhanh |
| Viết lời mới khi tạo lại | `pipeline.ts` | Sol (RunningHub) | Sol (OpenAI) `low` | Sol `medium`, nhanh |
| Phối nhạc | `director.ts` | Claude Sonnet 5.5 (RunningHub) | Sol (OpenAI) | Sol `low` |
| Soát ảnh cho video bạn hát | `singVideo.ts` | Sol (OpenAI) | Gemini 4 Hydrogen (RunningHub) | Sol `low`, dự phòng Sol qua RunningHub |
| Kịch bản MV (đang đóng) | `mvStory.ts` | GPT-6.1 Sol (RunningHub) | không có | Sol, thử lại khi mở MV |

Whisper (canh lời) là nhận dạng giọng nói, không phải LLM, nằm ngoài phương án này.
Hai lựa chọn viết lời `claude` và `gemini` trong `WRITERS` không hiện cho khách chọn. Đơn cũ mang giá trị đó sẽ dùng Sol.

## Benchmark

`npx tsx tools/bench_llm.ts` chạy cả chuỗi phân tích → viết lời (tối đa 3 lượt) → phối nhạc bằng đúng code và bộ soát của worker, với 8 câu chuyện hư cấu.

| Cấu hình | Số bài | Đạt ngay lượt đầu | Chờ, giữa | Chờ, lâu nhất | Một lần viết, giữa | LLM mỗi bài |
|---|---|---|---|---|---|---|
| `low` | 16 | 7 | 36 giây | 56 giây | 15 giây | $0.030 |
| `low`, nhanh | 8 | 3 | 25 giây | 37 giây | 10 giây | $0.060 |
| `medium` | 16 | 13 | 67 giây | 126 giây | 53 giây | $0.051 |
| **`medium`, nhanh** | 8 | **8** | **35 giây** | **49 giây** | 29 giây | **$0.091** |

- Gộp lại: `medium` đạt ngay lượt đầu 21/24 bài, `low` 10/24. Chế độ nhanh chỉ đổi tốc độ và giá, không đổi model.
- Lỗi xưng hô: `low` 2 lần ở lượt đầu (bộ soát bắt được, viết lại thì hết), `medium` không lần nào.
- Phân tích và phối nhạc: khoảng 4 và 5 giây mỗi lần, $0.003 và $0.005. Tăng lên `medium` thì hai bước này vẫn gần như không suy nghĩ thêm, nên không đáng đổi.

### Chấm mù lời bài hát

Một AI chấm độc lập (Claude) đọc 16 cặp lời cùng câu chuyện, không biết bản nào thuộc cấu hình nào:

| | `medium` | `low` |
|---|---|---|
| Số cặp thắng | **14** | 2 |
| Trong đó thắng rõ | 12 | 0 |
| Câu gượng hoặc tối nghĩa, tổng 16 bài | 22 | 57 |

Lời ở `low` hay lặp ý, ép vần và có câu cụt nghĩa dù vẫn qua bộ soát, vì bộ soát chỉ kiểm khung, thanh bằng trắc và xưng hô. Chưa có người nghe chấm.

### So với Claude Sonnet 5.5

Cổng `www.runninghub.ai/llm/v1` mà app đang dùng trả 502 cả từ máy cá nhân lẫn từ Cloudflare. Cổng cũ `llm.runninghub.ai/v1` chạy tốt từ máy cá nhân nhưng trả 403 cho Cloudflare, nên app không dùng được. Số liệu Sonnet dưới đây lấy qua cổng cũ.

**Phân tích và phối nhạc**, 8 câu chuyện, hai model làm trên cùng một lời:

| | Sol `low` | Sonnet 5.5 |
|---|---|---|
| Phân tích: chờ, giữa | 4 giây | 13 giây |
| Phối nhạc: chờ, giữa | 5 giây | 15 giây |
| Tiền hai bước, theo giá gốc | $0.007 | $0.021 |
| Hỏng | 0/8 | 0/8 |
| Chấm mù phân tích, số cặp thắng | 8 | 0 |
| Chấm mù phối nhạc, số cặp thắng | 7 | 1 |

**Viết lời**:

| | Sol `medium` | Sonnet 5.5, token như app | Sonnet 5.5 `medium`, nới 12.000 token |
|---|---|---|---|
| Qua bộ soát sau tối đa 3 lượt | 16/16 | 1/16 | 0/8 |
| Chờ cả bài, giữa | 67 giây | 190 giây | 342 giây |

- Chấm mù 7 cặp lời (lấy bản tốt nhất trong hai lần của Sonnet, không xét khung và thanh): Sol thắng 7, trong đó 6 thắng rõ. Câu chuyện thứ tám không có lời nào của Sonnet để so.
- Số viết lời của Sonnet **bị kéo xuống bởi cổng RunningHub**: app xin tắt suy nghĩ nhưng Sonnet vẫn suy nghĩ, nhiều lần dùng hết token mà chưa viết chữ nào. Những lượt viết xong bình thường vẫn thường lệch thanh bằng trắc giữa hai verse.
- Prompt viết lời được chỉnh theo Sol từ đầu, nên phần này không phải thước đo chung về hai model.
- Giá gốc hai model bằng nhau ($2 vào, $10 ra mỗi 1 triệu token). Anthropic đã xếp Sonnet 5.5 là bản cũ, bản hiện hành là 5.6 (chưa thử).

### Mốc để so

- Bản live từ 11 đến 23/12: 17 đơn dùng AI viết lời, 5 đơn đạt ngay lượt đầu, 9 đơn phải viết 3 lượt. Prompt và bộ soát có đổi trong thời gian này nên chỉ xem là tham khảo.
- Giá OpenAI ngày 24/12: $2 / 1 triệu token vào, $10 ra; chế độ nhanh gấp đôi.

## Làm thế nào

**Bước 1. Code trên v1**
1. `llm.ts`: một bảng cấu hình duy nhất (việc → mức suy nghĩ, tốc độ). Mọi chỗ gọi qua đây, không ghi tên model rải rác.
2. Đảo thứ tự: OpenAI trước; lỗi tạm thời hoặc hết tiền thì sang RunningHub `openai/gpt-6.2-sol`; cả hai hỏng thì chờ và thử lại tối đa 10 phút như hiện nay.
3. Thêm giới hạn thời gian cho mỗi lần gọi (hiện không có), để một lần gọi treo không giữ đơn.
4. Lượt "viết lời mới" khi tạo lại đang chạy nền sau khi trả lời, có thể bị Cloudflare ngắt sau khoảng 30 giây. `medium` viết lâu hơn mức đó, nên chuyển lượt này cho cron chạy.
5. Tình trạng hệ thống: OpenAI hỏng thành lỗi đỏ, RunningHub LLM hỏng thành cảnh báo vàng.

**Bước 2. Thử trên v1**
- Chạy kiểm thử tự động, rồi tạo thật vài bài qua Suno để nghe. Ngắt từng đường để xem dự phòng có nhảy đúng không.

**Bước 3. Lên bản chính** sau khi v1 đã nghe ổn.

Quay lại cách cũ chỉ cần đổi bảng cấu hình ở `llm.ts`.

## Rủi ro

- **Phụ thuộc ví OpenAI.** Hết tiền thì chuyển sang RunningHub, mà đường này đang hỏng. Nên bật tự nạp tiền ở OpenAI.
- **Chế độ nhanh đắt gấp đôi.** Bỏ đi thì còn khoảng $0.05 mỗi bài, chờ khoảng 67 giây, có bài hơn 2 phút.
- **Giới hạn tài khoản hiện tại:** 5.000 lượt gọi và 1 triệu token mỗi phút, tương đương trên 100 bài mỗi phút.

## Chưa kiểm chứng

- Sonnet gọi thẳng Anthropic, và Sonnet 5.6.
- Nghe bài hát thật từ lời `medium`: mới chấm trên chữ.
- Kịch bản MV bằng GPT-6.2 Sol.
- Tốc độ đo từ máy cá nhân, chưa đo từ Cloudflare.
