# Phương án: chuyển toàn bộ LLM sang GPT-6.2 Sol, gọi thẳng OpenAI

Ngày 2026-12-24. Chưa đổi gì trong app. Benchmark tốn $2.51 (chỉ LLM, không gọi Suno).

## Tóm tắt

- **Chuyển được.** 48/48 bài chạy thử bằng Sol đều qua bộ soát lời, bước phân tích và phối nhạc không hỏng lần nào.
- **Đề xuất cho bước viết lời: mức suy nghĩ `medium`, chạy chế độ nhanh (`service_tier: priority`).** Các bước còn lại để `low`, giá thường.
- Mỗi bài tốn khoảng **$0.09** tiền LLM, chờ khoảng **35 giây** trước khi gửi Suno.
- Đường chính là OpenAI. RunningHub giữ làm dự phòng với **cùng model Sol**, nên lời không đổi chất khi chuyển đường.
- **Chưa so được trực tiếp với Claude Sonnet 5.5** (đang phân tích truyện và phối nhạc): RunningHub LLM trả 502 với cả 3 model lúc đo.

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
- Khi RunningHub LLM sống lại: `npx tsx tools/bench_llm.ts rh low` để so với Sonnet trước khi bỏ hẳn.

**Bước 3. Lên bản chính** sau khi v1 đã nghe ổn.

Quay lại cách cũ chỉ cần đổi bảng cấu hình ở `llm.ts`.

## Rủi ro

- **Phụ thuộc ví OpenAI.** Hết tiền thì chuyển sang RunningHub, mà đường này đang hỏng. Nên bật tự nạp tiền ở OpenAI.
- **Chế độ nhanh đắt gấp đôi.** Bỏ đi thì còn khoảng $0.05 mỗi bài, chờ khoảng 67 giây, có bài hơn 2 phút.
- **Giới hạn tài khoản hiện tại:** 5.000 lượt gọi và 1 triệu token mỗi phút, tương đương trên 100 bài mỗi phút.

## Chưa kiểm chứng

- Chất lượng phân tích và phối nhạc so với Sonnet 5.5.
- Nghe bài hát thật từ lời `medium`: mới chấm trên chữ.
- Kịch bản MV bằng GPT-6.2 Sol.
- Tốc độ đo từ máy cá nhân, chưa đo từ Cloudflare.
