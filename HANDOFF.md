# SolSongs PoC: Handoff (repo/worker vẫn tên songreel)

Bài hát tặng riêng: trang chủ → khách điền bảng hỏi → AI viết lời tiếng Việt → Suno hát 2 bản → nghe thử 40s → thanh toán (giả lập) mở bản đầy đủ → tuỳ chọn dựng MV.

## Hai bản: chính thức và thử (chia lại 2026-12-22)

| | Chính thức | Bản thử |
|---|---|---|
| Tên miền | **solsong.ai** | **v1.solsong.ai** |
| Nhánh | **`main`** | **`v1`** |
| Worker | `songreel-poc` | `songreel-staging` (`env.staging` trong `wrangler.jsonc` của nhánh `v1`) |
| Deploy | `npm run deploy` | `npm run deploy:staging` |

- Tính năng mới: tách nhánh từ `v1`, PR vào `v1`, deploy v1 để thử. Duyệt xong mới đưa sang `main` (merge cả `v1`, hoặc cherry-pick riêng tính năng đó) rồi deploy solsong.ai.
- Sửa gấp cho bản chính thức: PR thẳng vào `main`, xong merge `main` ngược lại vào `v1`.
- `tools/check_branch.mjs` chặn deploy khi code không khớp `origin/main` (solsong.ai) hoặc `origin/v1` (v1).
- Nhánh `release` không dùng nữa. PR #58–#61 và #63–#66 chỉ có trên `v1`.
- Luôn kèm `CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709`.
- D1/KV: solsong.ai dùng `songreel` / `0be48f4b…` (dữ liệu khách thật), v1 đang dùng `songreel-staging` / `cca1bd0f…`.
- Migration: chạy trên DB của bản sắp deploy (`wrangler d1 migrations apply songreel-staging --remote --env staging` hoặc `songreel --remote`).
- Link trong email, link tải, link chia sẻ lấy theo `APP_BASE_URL` của từng bản (`appOrigin()` trong `pipeline.ts`), không ghi cứng tên miền.
- Gmail (mã đăng nhập, email bài xong): cả hai bản đã có `SMTP_GMAIL_USER`, `SMTP_GMAIL_APP_PASSWORD`. Cách hoạt động, xử lý lỗi 535, đổi key, gửi lại thư: `docs/GMAIL.md`. Bản thử dùng thanh toán mô phỏng nên không cần `VNPAY_HASH_SECRET`.
- **Đưa v1 sang bản chính (2026-12-25, nhánh `feat/release-to-main`):** `main` nhận toàn bộ code v1, riêng video chưa mở bán.
  - Công tắc `VIDEO_ENABLED` (`wrangler.jsonc`, `videoEnabled()` trong `payment.ts`): chỉ `"true"` mới bán Video ảnh kỷ niệm và Video bạn hát. `env.staging` và bản chính đều đặt `true` (bản chính mở bán từ 2026-12-26). Bỏ biến này thì khách thấy "Sắp ra mắt" và `POST /api/payments/vnpay/create` trả 409 cho đơn có video. Ngừng bán: xoá dòng `"VIDEO_ENABLED"` trong `vars` rồi `npm run deploy`. Xem thử giao diện: `?mock=1&soon=1`. Mockup `mockups/video-sap-ra-mat.html`.
  - Trước khi deploy solsong.ai: `npx wrangler d1 migrations apply songreel --remote` (`0022`–`0024`, chỉ thêm bảng và cột).
  - Sau deploy, cron tự thu bản acoustic cho đơn đã mua mà chưa có (ngày 25/12 có 1 đơn).
  - Watchdog và bot Telegram theo dõi cả hai bản (xem mục Watchdog). Deploy watchdog sau khi bản chính đã lên bản có entrypoint `Health`.
  - Merge xong thì merge `main` ngược về `v1`.
- **VNPAY tiền thật trên solsong.ai (2026-12-25, nhánh `feat/vnpay-live`):** `APP_ENV=production` + `VNPAY_ENV=production` + mã `SOLSONG1` + `https://pay.vnpay.vn/vpcpay.html`. Lệch một thứ thì `CONFIG_REQUIRED`. v1 vẫn giả lập, local vẫn sandbox.
  - Trình tự lên bản chính: `npx wrangler d1 migrations apply songreel --remote` (`0025` thêm cột `payment_attempts.gateway`: `sandbox`/`live`), đặt `VNPAY_HASH_SECRET` là khoá live, rồi `npm run deploy` ngay. Thiếu migration thì không tạo được giao dịch.
  - Bản live chỉ mở khoá khi nhận IPN (Return URL không chốt đơn), nên VNPAY phải khai IPN `https://solsong.ai/api/payments/vnpay/ipn` cho `SOLSONG1` trước khi bán.
  - **Đang tạm dừng thanh toán (từ 2026-12-30):** `PAYMENT_PAUSED="true"` trong `vars` của bản chính. Khách vẫn tạo và nghe thử; mọi nút mua chỉ mở popup "Đang cập nhật tính năng thanh toán" (`src/web/PaymentPaused.tsx`), `POST /api/payments/vnpay/create` trả 503, readiness trả `PAUSED`. IPN và trang kết quả vẫn chạy cho giao dịch tạo trước đó. **Mở lại:** xoá dòng `PAYMENT_PAUSED` trong `wrangler.jsonc` rồi `npm run deploy`. Đừng dừng bằng `PAYMENT_ENABLED=false`: web sẽ từ chối cả IPN. v1 vẫn giả lập, không bị ảnh hưởng. Chạy local muốn thử cổng sandbox: thêm `PAYMENT_PAUSED=false` vào `.dev.vars`. Xem giao diện: `?mock=1&paused=1`.
  - Tiền về trễ (từ 2026-12-26): IPN thành công, đúng chữ ký và số tiền thì luôn mở khoá, kể cả khi lượt đã `EXPIRED` hoặc `FAILED` (mã giao dịch của lần thành công thay mã cũ). Chỉ vào `REVIEW_REQUIRED` khi gói đó đã trả ở lượt khác. Trang kết quả đang mở không tự đổi sau khi đã báo hết hạn, khách phải tải lại.
  - QR trên bản live chuyển hướng sang cổng VNPAY, không gọi `genqr`.
  - Giá mở bài hát 149.000đ (đã trả lại ngày 2026-12-26, sau đợt thử cổng live bằng giá thấp). Đổi giá: `PRICES.song` trong `src/shared/catalog.ts` và số tiền trong `src/content/policies/*.md`, rồi deploy.
  - Giá thử 5.000đ mỗi sản phẩm: chỉ cho email đăng nhập nằm trong secret `PAYMENT_TEST_EMAILS`; khách khác trả giá thường. Thử xong: `npx wrangler secret delete PAYMENT_TEST_EMAILS`.
  - Tra soát và hoàn tiền qua cổng cần `VNPAY_QUERY_URL` (đang chờ VNPAY xác nhận địa chỉ); chưa có thì `/admin` báo chưa cấu hình.
  - Báo cáo doanh thu trong `/admin` chưa lọc theo `gateway`: đơn trả thử trước ngày chạy thật vẫn được cộng vào.
- **Thanh toán trên v1 là giả lập** (`PAYMENT_MOCK_ENABLED=true`, 2026-12-22): bấm thanh toán là mở khoá, không qua VNPAY, không cần `VNPAY_HASH_SECRET`; sổ ghi mã giao dịch `GIALAP…`. Chỉ có tác dụng khi `APP_ENV=staging`, nên solsong.ai không bị ảnh hưởng. Bản acoustic và tạo lại vẫn tốn tiền Suno thật. Bỏ cờ này thì v1 quay về cổng sandbox như dòng dưới.
- VNPAY trên bản thử: `APP_ENV=staging` cùng `VNPAY_ENV=test` được `paymentConfig` coi là môi trường `test` (ghi `payment_attempts.environment = 'test'`, không cần migration). `VNPAY_ENV` khác `test`, `APP_ENV` lạ hoặc URL cổng không phải sandbox vẫn báo `CONFIG_REQUIRED`. Kiểm tra: `node tools/payment_env_test.mjs` (Miniflare, secret giả, chặn mọi request ra ngoài). Chưa thử với cổng sandbox thật trên v1: cần deploy và đặt `VNPAY_HASH_SECRET`; IPN của mã `SOLYCTT1` chỉ trỏ về một worker nên v1 chốt đơn qua Return URL.
- 2026-12-21: solsong.ai về bản 19/12 (PR #57) cộng sửa chữ 20/12 và sửa link (version `9c10d53c`). Video ảnh kỷ niệm (#58), trang báo cáo (#59), Music Director (#60) chỉ có ở v1. Worker `songreel-v2` (bản 04/12) không còn gắn tên miền.

## Bỏ mã truy cập, đóng Xưởng MV (2026-12-22)

- Không còn mã truy cập (`POC_PASSCODE`, header `X-Passcode`) ở web lẫn API. Việc tốn tiền hoặc đổi đơn cần đăng nhập (`denied` trong `index.ts`). Các đoạn bên dưới còn nhắc "cần mã truy cập" là lịch sử.
- Xưởng MV đóng: `POST /api/mv` và `POST /api/mv/:id/approve` trả 410. Link cũ `?mv=<id>` vẫn xem và xuất được; `?studio=1` mở màn kết quả bình thường. Muốn mở lại thì phải có bước kiểm thanh toán gói MV ở máy chủ trước.
- Gỡ trang `?uat=1` và `POST /api/test/fixture-order`.
- Gỡ `POST /api/admin/payments/querydr` và `/refund`: tra soát, hoàn tiền làm trong trang quản trị (mục Quản trị `/admin`).
- Gỡ `tools/e2e_orders.py`, `e2e_mv.py`, `e2e_v18.py` (chạy bằng mã truy cập).
- Áp dụng cho cả hai bản: `v1` nhận thay đổi này khi merge `main` ngược lại (2026-12-23). Sau khi deploy mỗi bản: xoá secret bằng `npx wrangler secret delete POC_PASSCODE` (v1 thêm `--env staging`).

- **Trang chủ:** `src/web/Home.tsx` + `home.css`, lấy theo `ref/solsongs-v1.6.1.html` (logo sóng âm, lưới dịp tặng 3D ở `homeOccArt.ts`, giai điệu mẫu ở `homeBed.ts`). `?start=1` vào thẳng bảng hỏi.
- **Deploy gần nhất:** 2026-12-04, version `5b2d9ca5` lên **account tổ chức SOLYC** (nhánh `hide-tech-info`: phần âm nhạc theo v1.8, đã ẩn thông tin kỹ thuật khỏi giao diện khách). Migration `0005` đã chạy trên D1 remote. Secret `RUNNINGHUB_API_KEY`, `POC_PASSCODE` lấy từ `.dev.vars`; **chưa có `OPENAI_API_KEY`** nên mốc lời là ước lượng.
- **Giao diện khách không hiện thông tin kỹ thuật** (yêu cầu 2026-12-04): không có nút Kết nối AI, nhật ký agent, ô chọn AI viết lời (đơn mới dùng mặc định `sol`), mã bài, dòng URL trên trang nghe. Giữ chữ "(giả lập)" trên nút thanh toán.
- **Bản cũ trên account Qquankun** (`songreel-poc.quann111.workers.dev`, version `1728ac8d`) vẫn chạy code cũ và key RunningHub cũ (đã bị thu hồi), không còn deploy vào đó.
- **URL:** https://songreel-poc.quan-dv.workers.dev
- **Benchmark viết lời:** https://songreel-poc.quan-dv.workers.dev/bench/
- **Demo không tốn tiền:** thêm `?mock=1` vào URL (dữ liệu giả, không gọi AI)

## Hạ tầng

- **Cloudflare account tổ chức SOLYC (Quan.dv@solyc.net)** (`ea28840f37798a375f2c269f7b3ba709`), đã pin trong `wrangler.jsonc` từ 2026-12-01. Mọi lệnh wrangler đều chạy kèm `CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709`. Account cũ Qquankun (`6a959e87…`) không dùng nữa; không đụng worker `roomcraft-ai` ở đó.
- **Worker `songreel-poc`:**
  - Hono API trên `/api/*`. SPA React do binding `ASSETS` phục vụ.
  - Cron chạy mỗi phút để xử lý tiếp các đơn mà khách đã đóng tab.
- **D1 `songreel`** (`1acf107e-…`): bảng `orders` và `mvs`, xem `migrations/`. `0003_acoustic.sql` thêm cột `orders.acoustic`; `0004_mv_story.sql` thêm `mvs.story` và `mvs.approved_at`; `0007_regens.sql` thêm `orders.regens` (tạo lại); `0010_karaoke_paid.sql` thêm `orders.karaoke_paid` (karaoke trả phí). **Deploy bản có cột mới phải chạy `wrangler d1 migrations apply songreel --remote` trước.**
- **KV `songreel-blobs`** (`0be48f4b…`): lưu mp3 và ảnh bìa. Dùng KV vì token wrangler không có quyền R2.
- **Secrets:** `RUNNINGHUB_API_KEY`, `OPENAI_API_KEY` (LLM); từ 2026-12-25 bản chính và v1 dùng key riêng, ví RunningHub vẫn chung và `SMTP_GMAIL_USER` / `SMTP_GMAIL_APP_PASSWORD` (gửi mọi email, xem `docs/GMAIL.md`). Bản local nằm trong `.dev.vars` (đã gitignore).
- **Workers AI** (binding `AI`): Whisper `@cf/openai/whisper` đo mốc lời (dự phòng cho Whisper trên Modal), tính vào account SOLYC (10.000 neuron/ngày miễn phí, ~41 neuron/phút audio).
- **Gói Cloudflare:** account SOLYC đang ở gói **Free** (CPU 10 ms/request, không có Containers). Bước đo mốc lời cần ~0,7s CPU nên chỉ chạy được khi lên Workers Paid; trên gói Free nó thử 2 lần rồi quay về mốc ước lượng.
- **RunningHub** (`src/worker/runninghub.ts`) theo developer kit chính thức: https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/tree/main/developer-kit (`llms.txt`, `rh-api-contract.md`).
  - Endpoint và tham số chỉ lấy từ `model-registry.public.json` của kit, không tự đặt. Base URL giữ `https://www.runninghub.ai/openapi/v2` (key chạy trên `.ai`).
  - File cục bộ (ảnh khách) upload qua `/media/upload/binary` rồi mới dùng URL. `FAILED` và `CANCEL` đều là lỗi. Chỉ thử lại lỗi mạng, 429, 5xx. Response cuối lưu KV `rhraw/<taskId>` 30 ngày.
  - Registry còn liệt kê `seedance-v1.5-pro` nhưng gọi thật báo "đã ngừng dịch vụ" (2026-11-23).
  - **Suno có lúc trả Opus trong `.mp4`** dù đã gửi `audioFormat: mp3` (từ tối 2026-12-24). `src/worker/song.ts` nhìn nội dung file, không phải mp3 thì gửi Modal đổi (`POST /mp3` của `solsongs-slides`, 5 đến 30 giây, dùng `SLIDES_URL` + `SVC_TOKEN`). Modal hỏng thì đơn chờ, thử lại mỗi 30 giây, tối đa 15 phút. Mang sang bản nào thì bản đó phải có `SLIDES_URL`, và deploy app Modal trước worker.

## Pipeline (`src/worker/pipeline.ts`)

1. **Brief:** chuẩn hoá bảng hỏi, chặn nội dung vi phạm bằng regex `BLOCK`, tự chọn giọng khi khách để "Chọn giúp tôi".
2. **Lyricist:** từ 2026-12-24 mọi việc cần LLM (phân tích, viết lời, phối nhạc, soát ảnh, kịch bản MV) gọi qua `askLlm` trong `src/worker/llm.ts`, một model duy nhất **GPT-6.2 Sol**. **Từ 2026-12-25 OpenAI là đường chính (tạm thời)**, RunningHub bản `gpt-6.2-sol-saver` là dự phòng (giá 35% giá gốc), vì cổng LLM của RunningHub trả 502/504. Đổi lại: `MAIN` trong file đó. Khoảng $0.083 mỗi bài. Mức suy nghĩ, tốc độ, hạn giờ của từng việc nằm trong bảng `TASKS` ở file đó. Số đo và lý do: `docs/research/llm-sol.md`.
   - Viết lời: `medium`; qua OpenAI thì thêm chế độ nhanh (`service_tier: priority`, giá gấp đôi). Việc khác: `low`.
   - Soát ảnh chân dung vẫn gọi OpenAI trước (`openaiFirst`), RunningHub dự phòng: RunningHub không nói rõ bản saver chạy ở đâu và giữ dữ liệu thế nào.
   - Saver chỉ nhận kiểu stream, gọi thường thì trả 400.
   - Đường chính gọi thẳng OpenAI (`OPENAI_API_KEY`); hỏng (mọi loại lỗi) hoặc quá giờ thì sang `www.runninghub.ai/llm/v1`. Cả hai cùng lỗi tạm thời thì đơn không bị tính lượt viết, chờ 30 giây rồi thử lại, tối đa 10 phút từ lúc tạo đơn.
   - Ngày 24/12 cổng `www` của RunningHub trả 502; cổng `llm.runninghub.ai/v1` chạy từ máy cá nhân nhưng chặn Cloudflare (403), nên hiện mọi bài đều nhảy sang OpenAI (khoảng $0.084 mỗi bài thay vì $0.015).
   - "Viết lời mới" khi tạo lại chạy ở lần hỏi tiếp của trang hoặc cron, không chạy trong `waitUntil` (bị ngắt sau ~30 giây).
   - `writer` trong đơn luôn là `sol`; `claude`, `gemini` chỉ còn ở đơn cũ, viết lại cũng dùng Sol.
   - Prompt nằm ở `src/worker/prompts.ts`, chỉ phía server.
   - Nếu model trả JSON hỏng, server tự cắt bớt rồi parse lại.
3. **Critic** (`src/worker/critic.ts`, theo skill `ref/sol-songwriting`, 2026-12-06): đúng 5 phần của bài 2 phút, 16–20 câu, câu tối đa 9 tiếng, tên người nhận trong điệp khúc, và **Verse 1/2 khớp số câu, số tiếng, bằng/trắc từng vị trí** (port phần so cặp của `scripts/check_lyrics.py`, cho kết quả giống script trên bài mẫu). Lỗi trả về chỉ rõ câu và vị trí tiếng để AI sửa. Thanh cuối câu khác nhau và ít vần chỉ ghi chú. Vi phạm thì sửa, tối đa 3 lần gọi tổng cộng; hết lượt vẫn gửi Suno.
4. **Music Director:** ghép style tags (thể loại, cảm xúc, thời đại, giọng, nhạc cụ, BPM) và gắn tag cho lời (`[Verse 1]`, `[Pre-Chorus 1]`, `[Chorus]`, `[Bridge]`, `[Final Chorus]`, `[Outro]`, cuối là `[End]`).
   - **Bài tối đa 2 phút** (2026-12-25, thay bố cục 10 phần ~3 phút): Verse 1 (4 câu), Chorus (4), Verse 2 (4, cùng khung Verse 1), Chorus, Outro (2), tổng 18 câu, mỗi câu 5–8 tiếng (tối đa 9). Gửi Suno `duration: 117` (`SONG_SECONDS`; Suno lệch tối đa ~2,5 giây), cả bản acoustic và tạo lại. Lời khách dán: tối đa 28 câu (`OWN_LONG_LINES`), dài hơn thì báo rút bớt; đo thật 16 và 23 câu ra 119,6–122,3 giây với `duration: 120`, 24–28 câu chưa đo. Đơn cũ lời 29 câu tạo lại giữ lời / thu acoustic vẫn 180 giây vì ép 2 phút sẽ cắt lời. Thử 8 câu chuyện mẫu với LLM thật (OpenAI, `bench_llm.ts medfast`): 8/8 đạt đúng 18 câu, 6/8 đạt ngay lượt đầu, giữa 30 giây, $0.083 mỗi bài. Đo thật với `duration: 117` (2026-12-25, 1 lần tạo): 117,07 và 117,26 giây, đủ 18 câu, $0.08.
   - Bench lời (`npx tsx tools/bench_skill.ts`, 2 brief, prompt + critic thật, tối đa 3 lần viết, kết quả `out/bench/skill-*.json`): **GPT-6.2 Sol** đạt khung ngay lần đầu cả 2 brief, ~36 giây, script của skill báo PASS. GPT-6.1 Sol 94–330 giây (có lần JSON hỏng). Gemini 4 Neon ~5 giây/lần nhưng 3 lần vẫn lệch bằng/trắc. Claude Opus 5.5 và Fable 5.2 hết token ở `max_tokens` 6000, 60–90 giây/lần.
   - Đo thật trên local 2026-12-06 (Ballad, GPT-6.2 Sol, `duration: 180`): lời đạt lần đầu sau 31 giây, Suno 48 giây, tổng ~80 giây; 2 bản 179,6 và 181,2 giây, $0.08. Bản 1 nhỏ dần đều; bản 0 còn -13 dB ở giây 176 rồi tắt trong ~2 giây, **chưa nghe kiểm** có bị cắt đoạn Outro không.
   - Trước đó, không ép `duration` với câu 9–10 tiếng (GPT-6.1 Sol, 3 lần viết, ~6 phút): 2 bản 4:17 và 4:20.
   - Bố cục cũ (v1.8, 18 câu, `duration: 120`) đo 119,6s và 119,9s.
5. **Producer:** Suno v6 custom (`/rhart-audio/suno-v6/custom`, $0.08 cho 2 bản). Link kết quả chỉ sống 24h nên tải ngay về KV.
6. **Đẩy đơn:**
   - `GET /api/orders/:id` chạy bước tiếp theo ngay trong request. Viết lời bằng Sol có thể mất khoảng 40s.
   - Khoá `busy_until` trong D1 chặn 2 request gọi trùng một bước.
7. **Bản acoustic (mua kèm):** `POST /api/orders/:id/acoustic` (cần mã truy cập) gửi Suno thu lại cùng lời với style guitar/piano mộc (`ACOUSTIC_STYLE`), giữ nhịp và giọng của bản chính.
   - Suno ra 2 bản, chỉ giữ bản đầu, lưu KV `audio/<id>/acoustic`. Trạng thái nằm trong cột `orders.acoustic` (JSON).
   - **Tự thu sau khi trả tiền** (`fulfillAcoustic`, 2026-12-25): chốt thanh toán ghi 1 dòng `fulfillment_jobs` (`QUEUED`); server lấy ra làm khi khách mở đơn và trong cron, không cần trình duyệt gọi `/acoustic`. Lỗi thì thử lại sau 1, 5, 15, 60, 180 phút rồi mới báo khách; ví hết tiền thì chờ nạp, không tính lượt. Trước đó không có chỗ nào xử lý dòng này nên mua xong không có bài.
   - `songsOf` (`song.ts`): một task Suno có lúc trả 1 bài `.mp3` + 1 bài `.mp4`, phải lấy cả hai. Bản cũ thấy mp3 là bỏ mp4 nên lượt tạo chỉ ra 1 bài.
   - `GET /api/orders/:id` và cron hỏi tiếp khi đang thu. Lỗi thì gọi lại endpoint để thu lần nữa.
   - Đo thật trên local: xong sau khoảng 50 giây.

## MV kể chuyện theo workflow CAM V1.1 (`src/worker/mvStory.ts`, `sq.ts`, `mv.ts`, `src/shared/mv.ts`)

Port logic từ workflow CAM V1.1 (`ref/CAM_CREATIVE_AI_MV_PIPELINE_V1_1/`, bản desktop của sếp ở repo `SOLYC/pipeline-studio`), làm ngày 2026-12-01 trên nhánh `cam-mv-port`. Khác CAM: 10 mốc duyệt gộp thành 1 (khách duyệt storyboard), chạy tự động trên RunningHub thay Higgsfield MCP, ghép trên trình duyệt thay Creatomate.

Khách đã có bài → vào Xưởng MV, chọn mức, khổ 9:16/16:9, tuỳ chọn tối đa 3 ảnh người nhận → server dựng storyboard → khách duyệt → server quay clip → trình duyệt ghép video. **Cả 3 mức chạy chung pipeline và chung Seedance 2.5, chỉ khác độ phân giải** (`MV_TIERS`):

| Mức | Giá bán tạm | Video | Giá clip | Chi phí AI ước tính (bài ~1:35) |
|---|---|---|---|---|
| Amateur | +299.000đ | Seedance 2.5 480p | $0.13/giây (đo thật 2026-12-01: $0.52 cho 4s, 38.830 token) | ~$13 |
| Pro | +1.000.000đ | Seedance 2.5 720p | ~$0.29/giây (suy theo số điểm ảnh, chưa đo) | ~$28 |
| Cinematic | +2.500.000đ | Seedance 2.5 1080p gốc (`native1080p`) | ~$0.66/giây (suy, chưa đo) | ~$63 |

**Chú ý giá:** chi phí AI của mức Amateur (~$13 ≈ 340.000đ) đã cao hơn giá bán 299.000đ. Cần chốt lại giá hoặc độ dài video trước khi bán thật.

Endpoint video: `bytedance/seedance-2.5-token/multimodal-video` (omni reference, 0–30 ảnh tham chiếu, 4–30s, tính theo token). Registry chỉ có bản `-token`; bản `global` chỉ có `draft-to-video`. Clip 4s 480p chạy mất 348 giây (đo thật), nên giới hạn quay clip là 90 phút.

1. **`timing`:** mốc lời đo thật bằng `lyricSync.ts` (tách giọng + Whisper, xem "Mốc lời đo thật"). Bước này nhiều lượt: đang chờ tách giọng thì giữ stage `timing`, cron hỏi tiếp. Ra danh sách **beat**: mỗi câu hát 1 beat, nhạc dạo dài thành beat riêng (`planShots`).
   - Không đo được thì dùng mốc ước lượng; lý do ghi ở `story.timingNote`.
   - Kiểm tra căn lời trên 1 kết quả Whisper: `node --experimental-strip-types tools/align_check.ts <whisper.json> <lyrics.txt> <duration>`.
2. **`script`:** GPT-6.2 Sol (chưa đo, đổi từ 6.1 khi gom LLM; MV đang đóng) (`MV_STORY_SYSTEM` trong `prompts.ts`, theo skill cam-mv-scriptwriter / cam-sq-breakdown / cam-asset-minimizer / cam-shot-designer):
   - Trục chuyện 5 bước (setup → desire → obstacle → reversal → payoff), logline, final image. Không minh hoạ từng câu hát.
   - Gom beat thành **SQ** 5–15 giây, liền mạch, phủ hết bài. `sq.ts` kiểm tra; AI chia sai thì gom tự động (`greedyGroups`). Kiểm tra: `node --experimental-strip-types tools/sq_check.ts`.
   - Asset tối thiểu: `chr_01` (luôn là người nhận) tới tối đa 4 nhân vật, 2–4 bối cảnh, tối đa 2 đạo cụ.
   - ShotSpec mỗi SQ: keyframe, intent, blocking, camera (cỡ cảnh, lens, khẩu, độ cao, chuyển động có lý do), 2–3 nhịp hành động có giờ, trạng thái đầu/cuối, cách nối sang SQ sau.
3. **`sheets`:** Seedream 5.5 vẽ master theo template CAM: nhân vật 3 khung (cận mặt, toàn thân trước, toàn thân sau; có ảnh khách thì làm tham chiếu cho `chr_01`), bối cảnh không người, đạo cụ nền trơn.
4. **`frames`:** Seedream 5.5 vẽ **1 keyframe mỗi SQ** từ các master. Vẽ hỏng 2 lần thì dùng ảnh bối cảnh.
5. **`review`:** dừng lại, không tính giờ. Khách bấm "Duyệt và quay video" → `POST /api/mv/:id/approve` (cần mã truy cập).
6. **`clips`:** Seedance 2.5 quay mỗi SQ, ảnh tham chiếu = keyframe + master nhân vật/bối cảnh/đạo cụ. Prompt ghép trong code theo thứ tự CAM (REFERENCE PRIORITY → SCENE & INTENT → BLOCKING → CAMERA → ACTION TIMING → CONTINUITY → AUDIO → NEGATIVE), kết bằng "NO MUSIC". Không tạo tiếng. Clip dài = làm tròn lên độ dài SQ, phần dư cắt khi ghép.
   - Link RunningHub quá 20 giờ thì upload lại keyframe và master từ KV.
7. **Ghép:** trên trình duyệt, MV mới cắt thẳng giữa các SQ (MV cũ vẫn mờ dần). `GET /api/mv/:id/timeline` trả `timeline.json` theo schema CAM để sau này ghép server bằng Creatomate.
8. **Lỗi và giới hạn:** mỗi ảnh/clip thử tối đa 2 lần; clip hỏng thì SQ thành ảnh tĩnh. Từ lúc tạo tới storyboard tối đa 40 phút; từ lúc duyệt tới xong clip tối đa 90 phút.
9. **Chưa làm so với CAM:** dò beat/phách (`beat_map`), chọn take, tạo lại từng SQ, ghép server (Creatomate), QC tự động.

Pipeline cũ (khung đầu + khung cuối, Veo 3.1 fast / Seedance 2.0 mini) đã gỡ ngày 2026-12-01; trước đó nữa là kiểu "lai" và "toàn clip". MV cũ đã dựng xong vẫn mở xem và xuất video được.

Phụ đề trong video chạy theo mốc đo được (`lineTimes`), không hiện chữ trong lúc nhạc dạo.

## Phần âm nhạc theo thiết kế v1.8 (`ref/solsongs-v1.8.html`, làm 2026-12-04)

v1.8 bỏ Xưởng MV khỏi luồng chính, thay bằng **Album**, link chia sẻ và gói tải về. Thanh toán vẫn giả lập nhưng trạng thái mở khoá giờ lưu ở server (`migrations/0005_unlock_album.sql`).

- **Tab trên cùng:** Trang chủ / Bài hát / Album. Xưởng MV không còn tab; link cũ `?studio=1`, `?mv=` vẫn mở được.
- **Trang chủ:** chép nội dung v1.8 (album mang ảnh người ấy, 4 bước Kể → Nghe thử → Mở khoá & chia sẻ → Giữ mãi, FAQ về WAV +99k và link chia sẻ, nút "Tạo album" ở chân trang).
- **Màn kết quả:** mở khoá 149k. Mua kèm: **tải về chất lượng cao +99k** (`PRICES.download`), bản acoustic +49k.
  - `POST /api/orders/:id/unlock {chosen, download, acoustic}` (cần mã truy cập): lưu `unlocked_at`, `chosen`, `dl_paid`, cấp `share_code` 8 ký tự, đặt bản acoustic nếu chọn.
  - Sau khi mở khoá: link chia sẻ `/s/<code>` có nút sao chép, nút "Xem trang nghe như người nhận ↗", hộp tải về.
  - Gói tải về: nút WAV từng bản (giải mã mp3 rồi ghi WAV 16-bit 44,1 kHz ngay trên trình duyệt, `src/web/wav.ts`, giống bản ref) và lời bài TXT. Chưa mua thì có nút mua 99k (`POST /api/orders/:id/download`).
  - WAV làm từ mp3 của Suno nên không thêm chi tiết so với bản gốc. Suno có `audioFormat: wav` nếu sau này cần WAV gốc (file khoảng 20 MB mỗi bản, vẫn vừa giới hạn KV 25 MB).
  - Metadata như file nghệ sĩ (2026-12-15, mockup `mockups/tai-ve-metadata.html`):
    - Mỗi bản có thêm nút MP3. `GET /api/orders/:id/mp3/:take` (cần `dl_paid`) gắn tag ID3v2.3 vào MP3 gốc trong KV, không nén lại (`src/worker/download.ts`, `src/shared/id3.ts`).
    - Tag gồm: tên bài, nghệ sĩ và album artist "Sol Songs", album = tên bài, thể loại, năm, số bản, ghi chú (dành tặng · từ · solsong.ai), © năm Sol Songs, lời bài hát (USLT), ảnh bìa (APIC).
    - WAV lấy từ MP3 đã gắn tag: nhúng nguyên khối ID3 vào chunk `id3 ` và thêm `LIST/INFO`.
    - Nút tải ở trang nghe `/s/` cũng dùng MP3 có tag.
- **Trang nghe cho người nhận** `/s/<code>` (`Listen.tsx`, `GET /api/s/:code`): tên người nhận, tên bài, người gửi, lời nhắn, trình phát trọn bài, lời sáng theo câu đang hát. Ai có link đều mở được.
- **Trình phát kiểu app nghe nhạc** cho `/s` và `/a` (`PlayerControls.tsx`, mockup `mockups/player-playlist.html`, bản xem cho sếp ở `/reports/player-playlist/`): khung video lyric (canvas 9:16, cao tối đa 58vh), thanh tua kéo được, nút điều khiển, màn hình khoá (Media Session). Album: trộn bài, bài trước/sau, lặp (tắt → cả album → 1 bài), danh sách có ảnh bìa + thời lượng, công tắc tự phát bài tiếp; tạm dừng/tua phát lại `AudioBufferSourceNode` từ giây đó (`play(..., from)`). Trang 1 bài: lùi/tới 10 giây, lặp bài, nút tải chỉ hiện khi người gửi đã mua gói tải về (`dlPaid`). `/api/s/:code` và track album có thêm `coverUrl` (`sentCover`).
- **Tạo lại sau khi thanh toán** (mockup `mockups/regenerate.html`, bản xem cho sếp ở `/reports/regenerate/`, làm 2026-12-06): mỗi gói 3 lượt tạo (lượt đầu + `MAX_REGENS` = 2 lượt tạo lại), mỗi lượt 2 bản, tối đa 6 bản. Không tính thêm tiền.
  - `POST /api/orders/:id/regen {mode}` (cần mã truy cập, đơn phải đã mở khoá). `music` = giữ lời của bản đang gửi đi, gửi Suno ngay. `lyrics` = AI viết lời mới từ bảng hỏi (prompt `NEW_VERSION_FEEDBACK` trong `prompts.ts`, tối đa 2 lần viết + critic) rồi gửi Suno.
  - Trạng thái ở cột `orders.regens` (JSON, `migrations/0007_regens.sql`): `lyrics → running → ready | failed`. Chỉ 1 lượt chạy một lúc; ghi có điều kiện để 2 request cùng lúc chỉ 1 lượt được ghi. Lượt lỗi không tính lượt. `advanceRegen` dùng chung khoá `busy_until` với bản acoustic, chạy từ GET đơn, `waitUntil` sau POST và cron.
  - Bản mới nối vào `orders.takes` với `round` 1–2 (KV `audio/<id>/<n>`, `cover/<id>/<n>`). Lời của từng bản: `lyricsOf(row, take)` phía worker, `takeLyrics(order, take)` phía client; dùng cho trang nghe `/s`, album, mốc lời, video lyric.
  - Màn kết quả: bản chia theo lượt (tiêu đề "LƯỢT n" khi có hơn 1 lượt), hàng "Tạo lại" + chấm đếm lượt, hộp chọn 2 cách, ô chờ khi đang tạo, khung lời đổi theo bản đang chọn. Cuối trang: "Tạo album từ bài hát này" trên "Tạo bài hát khác".
  - Đã thử thật trên local 2026-12-06: 1 lượt `music` ra 2 bản sau ~40 giây, $0.08. Lượt `lyrics` mới chỉ thử bằng `?mock=1`.
- **Karaoke** (mockup `mockups/karaoke.html`, bản xem cho sếp ở `/reports/karaoke/`, làm 2026-12-06): cho bản đang gửi đi, khối Karaoke trong thẻ "Đã mở khoá" (`KaraokeBox.tsx`).
  - Từ 2026-12-11 là lựa chọn trả phí 49.000đ như bản acoustic (mockup `mockups/karaoke-tra-phi.html`): ô chọn lúc thanh toán (`unlock` nhận `karaoke`), hoặc mua thêm sau khi mở khoá (`POST /api/orders/:id/karaoke`). Chưa mua thì `GET /api/orders/:id/karaoke` trả 403, `beat.wav` trả 404.
  - Cột `orders.karaoke_paid`: 0 chưa mua, 1 đã mua, 2 tặng kèm. Migration `0010` đặt 2 cho mọi bài đã mở khoá trước đó (lúc mua được hứa karaoke miễn phí): vẫn dùng được, nhãn "Miễn phí", không cộng vào tiền đã chi ở trang tài khoản.
  - **Beat WAV** (`src/worker/karaoke.ts`): lấy `instrumental.wav` trong zip tách giọng (mureka stem-song). Thứ tự ưu tiên: zip của bước đo mốc lời còn trong 20 giờ (`freshStemZip`, `lyricSync` giờ lưu `zipUrl`) → theo dõi chung task tách giọng của bước đo mốc lời đang chạy (`syncStemTask`) → tự gửi task mới ($0.06). Giải nén theo luồng (`zipStream`), cắt phần 16 MB vào KV `beatpart/<id>/<take>/<i>` (WAV 2 phút ~21 MB, quá giới hạn 1 value KV khi bài dài). Trạng thái ở KV `beat/<id>/<take>`: `stem → extract → ready | failed`, khoá `busyUntil` khi giải nén, tối đa 2 lần thử.
  - `GET /api/orders/:id/karaoke?take=` (đơn phải đã mở khoá): trả `{status: none|preparing|ready|failed}`, chưa có thì bắt đầu đo mốc lời + tách nhạc nền ở `waitUntil`. `&retry=1` sau khi lỗi: gửi lại ngay, task chung vừa hỏng thì gửi task riêng. Cron `sweepBeat` đẩy tiếp. `GET /api/karaoke/:id/:take/beat.wav` ghép các phần thành 1 file.
  - **LRC / SRT** (`src/web/karaoke.ts`): dựng từ mốc lời (`/timing`), mốc đo thật nếu có, không thì ước lượng.
  - **Video karaoke**: canvas 1280×720, nền là ảnh bìa làm mờ (`ctx.filter`, trình duyệt không có thì phóng ảnh nhỏ), tên bài + ảnh bìa, 2 dòng lời ở dưới (câu chẵn trên, lẻ dưới), chữ đang hát tô vàng theo mốc từng chữ, chấm đếm ngược trước câu đầu và sau đoạn nghỉ dài hơn 6 giây. Ghi bằng MediaRecorder theo thời gian thật, phát nhạc nền ra loa. `AudioContext` phải tạo ngay lúc bấm (Safari chặn âm thanh tạo sau `await`). Phải giữ tab hiện trên màn hình (tab ẩn thì `requestAnimationFrame` dừng).
  - **Mốc lời phải đo thật:** video và LRC/SRT chờ bước đo mốc lời xong (`timing` trong `/karaoke`: `measuring | measured | estimated`); nút mờ và hiện "Đang khớp lời…". Mốc ước lượng lệch tới 12 giây (đo trên 1 bài thật), chỉ dùng khi đo không được và có ghi chú cho khách.
  - Bước đo mốc lời giờ gửi lại tách giọng 1 lần khi RunningHub báo lỗi (`MAX_STEM_TRIES`, hay gặp "model busy"). Karaoke tách bằng task riêng thì đưa zip sang (`adoptStemZip`) để bước đo mốc lời đo bằng zip đó.
  - Cron local: gọi `/cdn-cgi/handler/scheduled` (đường `/__scheduled` bị trả SPA).
  - Đã thử thật trên local 2026-12-06: tách beat 1 bản ($0.06, ~1 phút; lần đầu RunningHub báo quá tải, thử lại thì được), file WAV đúng; xuất video karaoke trên Chromium; bước đo mốc lời tự gửi lại sau lỗi quá tải và khớp 18/18 câu. Chưa thử trên Safari/iPhone, chưa thử đường `adoptStemZip` bằng task thật.
- **Hát lời của bạn** (khách đã có lời; mockup `mockups/own-lyrics.html`, bản xem cho sếp ở `/reports/own-lyrics/`, làm 2026-12-06): 2 thẻ "Viết lời giúp tôi" / "Tôi đã có lời" ở đầu chương 1. Chọn "có lời" thì chương Điều đặc biệt + Kỷ niệm gộp thành chương **Lời bài hát** (bảng hỏi còn 7 chương). Cùng giá 149k, cùng 3 lượt tạo.
  - `Answers` thêm `lyricsMode: 'write' | 'own'`, `ownLyrics`, `ownTitle`, `ownRights` (đơn cũ không có = `write`). `OrderView.ownLyrics`.
  - `src/shared/ownLyrics.ts` dùng chung client + worker: `parseOwnLyrics` giữ nguyên từng chữ, chỉ chia đoạn. Nhận nhãn `[bất kỳ]`, `(Chorus)`, `ĐK:`, `Verse 2:`, `Bridge`… (ngoặc tròn chỉ nhận nhãn quen thuộc, để `(x2)` vẫn là lời). Không có nhãn thì chia theo dòng trống, đoạn lặp lại nguyên văn là điệp khúc. `checkOwnLyrics`: chặn khi dưới 6 câu hoặc quá 5000 ký tự (giới hạn trường `prompt` của Suno v6 custom); nhắc (không chặn) khi trên 32 câu hoặc có câu trên 14 chữ. `ownTitle`: để trống thì lấy câu đầu điệp khúc.
  - Worker (`pipeline.ts`): `validateAnswers` bỏ yêu cầu kỷ niệm, bắt buộc tick xác nhận quyền dùng lời. Lời vẫn qua bộ lọc `BLOCK`. `stepLyrics` bỏ AI viết lời và critic, gửi Suno ngay; trên 28 câu thì không ép `duration` 120 giây. Tạo lại chỉ cho `music` (API từ chối `lyrics`). Màn chờ ẩn 2 agent viết/soát lời.
  - Đã thử thật trên local 2026-12-06: 1 đơn 17 câu có nhãn ra 2 bản 119,6 giây, $0.08, 0 token LLM; tên bài tự lấy câu đầu điệp khúc. Đơn thiếu tick quyền và đơn có từ bị chặn đều bị từ chối. Giao diện (chương 7, xem trước, cảnh báo, hộp tạo lại chỉ còn "Giữ lời, đổi giai điệu") thử bằng `?mock=1`. Chưa nghe lại xem Suno hát đúng từng chữ không, chưa thử lời dài trên 28 câu.
- **Preview khi gửi link** (`src/worker/sharePreview.ts`): `/s/*` và `/a/*` chạy qua worker trước (`run_worker_first`). Worker lấy `index.html` rồi chèn thẻ `og:`/`twitter:` (ảnh bìa của bản gửi đi hoặc ảnh album, tên bài, người tặng + lời nhắn) để Zalo/Messenger/Facebook hiện thumbnail. Mã không có thì trả trang thường. Zalo/Facebook cache preview: link đã gửi trước đó cần quét lại (Facebook Sharing Debugger).
- **Mốc lời** `GET /api/orders/:id/timing?take=&dur=` (`timing.ts`): có kết quả đo thật (`lyricSync.ts`) thì trả mốc đo, chưa có thì trả mốc ước lượng và bắt đầu đo ngầm. Mốc từng chữ lấy từ bước đo (`TimedLine.words`, đo từ 2026-12-15); kết quả đo cũ và mốc ước lượng thì chia theo độ dài chữ. Từ 2026-12-26 mỗi chữ bắt vào chỗ giọng bật lên hoặc đổi âm sắc (`voice.changes`) ở bất cứ đâu trong khoảng Whisper gán cho nó, vì sau một chữ ngân dài Whisper hay báo chữ kế sớm cả giây. Lưu KV `timing/...` 60 ngày. Mở khoá hoặc đổi bản gửi đi cũng bắt đầu đo bản đó.
- **Album** (`Album.tsx`, `album.ts`, `lyricVideo.ts`): tên album, dành tặng, dòng phụ, ảnh bìa (bắt buộc), kiểu Polaroid sáng/đêm, các bài đã tạo trên trình duyệt này (localStorage `solsongs_orders`).
  - Phòng nghe: video lyric 9:16 vẽ trên canvas, chép `alPaint()` của bản ref (polaroid, lời theo từng chữ, sóng âm theo nhạc, logo). **Từ 2026-12-26 tạm tắt chữ chạy** (`SHOW_LYRICS = false` trong `lyricVideo.ts`, ảnh bìa phóng to lấp chỗ trống) và logo ghi `solsong.ai`; mockup `mockups/album-bo-chu-chay.html`. Trang nghe `/s`, album `/a` và file tải về dùng chung khung này; karaoke và Video ảnh kỷ niệm không đổi. Bài chưa mở khoá chỉ phát đoạn nghe thử 40s.
  - Xuất video lyric: MediaRecorder trên trình duyệt, 720×1280, theo thời gian thật của bài; cần gói tải về của bài đó. Đo thật: bài 2 phút ra MP4 51 MB. **Phải giữ tab hiện trên màn hình**, tab chạy nền thì trình duyệt ngừng vẽ khung hình.
  - Có ảnh bìa thì tự lưu album lên server (`POST /api/albums` cần mã truy cập, trả `code` + `token`; sửa bằng `PUT /api/albums/:code` với header `X-Album-Token`). Token nhớ trong localStorage `solsongs_album`.
  - **Mua và tải ngay trong Album** (2026-12-31, `AlbumBuy.tsx`, mockup `mockups/album-mua-tai.html`): bài chưa mua có nút "Mua bài" ở danh sách; dưới trình phát có "Tải về máy" (chọn sẵn mức kèm tải về) và "Chỉ nghe và gửi link". Các nút này mở cửa sổ chọn bản 1/2 và gói (149k, hoặc 248k kèm tải về). Bài đã mua mà chưa có gói tải thì nút 99k đi thẳng tới thanh toán. Mỗi giao dịch vẫn cho 1 bài. Mã giao dịch nhớ trong sessionStorage `solsongs_pay_album`: PAID thì về `/?album=1&song=<đơn>&paid=1` (chọn sẵn bài, cuộn tới nút tải), lỗi thì màn kết quả có nút "Quay lại album". Khách bị chuyển sang trình duyệt khác thì về trang bài hát như cũ.
  - Các bài đang chọn (cả bài chưa mua) nhớ trong localStorage `solsongs_album_picks`, vì `GET /api/a/:code` chỉ trả bài đã mua; thiếu nó thì tải lại trang là bài chưa mua rớt khỏi album.
  - Trang `/a/<code>`: bài có gói tải thì có nút tải MP3; chưa có thì chỉ trình duyệt đã tạo album thấy nút mua gói tải, dẫn về xưởng album.
  - Link album `/a/<code>` (`AlbumPublic`, `GET /api/a/:code`): ảnh bìa, phòng nghe phát lần lượt các bài đã mở khoá.

## Frontend (`src/web/`)

- React 19. Trang chủ, bảng hỏi, màn chờ, màn kết quả và Xưởng MV tự vẽ bằng HTML/CSS lấy từ `ref/solsongs-v1.6.1.html`, không dùng thư viện component nào (đã gỡ Astryx):
  - `StudioShell.tsx`: thanh trên cùng (logo sóng âm, tab Trang chủ / Bài hát / Xưởng MV, nút "Kết nối AI") và lớp bọc `.studio`. Tab Xưởng MV chỉ bấm được khi bài đã xong; nút "Kết nối AI" chỉ hiện thông báo đang phát triển.
  - `app.css`: chỉ phần nền chung (box-sizing, font, nền tối), giống đầu CSS của bản ref.
  - `studio.css`: CSS của bản ref lồng trong `.studio`. Phần riêng của app nằm ở cuối file.
  - `Wizard` (2 bước từ v3.6, cột tiến trình bên trái), `Waiting`, `Result`.
  - `MvStudio` có 2 trạng thái:
    - Chưa dựng (`?studio=1`): thẻ "Nguyên liệu" cho chọn ảnh nhân vật, khung hình, mức Amateur/Pro/Cinematic, mã truy cập, rồi bấm "▶ Dựng MV". Storyboard hiện các cảnh dự kiến, phòng chiếu phát bài kèm phụ đề.
    - MV kể chuyện ở bước duyệt: hộp "Duyệt và quay video" kèm chi phí clip, logline, ảnh nhân vật/bối cảnh, chỉ đạo diễn xuất và khung cuối từng cảnh.
    - Đã dựng (`?mv=<id>&tier=`): thông tin MV, tiến độ, nút "Tạo file MV ↓", timeline bấm để tua, storyboard có ảnh/clip.
    - Bản ref còn cho nhập lời, sửa mô tả và tạo lại từng cảnh; app chưa có API đó nên bỏ.
- Trang benchmark `/bench/` (sinh bởi `tools/bench_lyrics.py`) cũng theo giao diện v1.6.1.
- So với bản ref, app bỏ: "Dựng MV từ bài có sẵn", phong cách hình, độ phân giải clip, cách chia cảnh. App thêm ở chương 8: chọn AI viết lời và mã truy cập.
- Màn kết quả:
  - Hộp thanh toán có 2 ô mua kèm: gói tạo phim Amateur +299k và bản acoustic +49k; nút hiện đúng tổng. Tích acoustic thì sau khi thanh toán (giả lập) app gọi thu bản acoustic thật, xong hiện thành "Bản acoustic" trong trình phát và nút tải.
  - Hộp "Biến bài hát thành thước phim" chỉ có lời giới thiệu và nút "Mở Xưởng MV →", như bản ref. Form dựng MV nằm trong Xưởng MV.
  - Trạng thái đã thanh toán nằm trong `App` nên đi Xưởng MV rồi quay lại vẫn giữ. Tải lại trang thì mất (thanh toán còn giả lập), trừ khi đơn đã đặt bản acoustic.
  - Nghe thử 40s bắt đầu từ khoảng 1/4 bài, vì Suno không trả mốc điệp khúc.
  - Lời bài mờ từ sau điệp khúc đầu.
- Nghe thử (màn kết quả): máy chủ cắt sẵn đoạn 40 giây từ 1/4 bài (`mp3Preview`, khoá KV `preview/<id>/<n>`, metadata `from`), trả qua `/api/media/preview/...` có chữ ký, không cần thanh toán. Bài cũ chưa có đoạn cắt (hoặc đoạn cắt từ đầu bài) thì cắt lại lúc nghe lần đầu. Bản đầy đủ chỉ có link khi đã thanh toán. File trả kèm `X-Preview-Start`/`X-Preview-Total` (vị trí đoạn trong bài, độ dài cả bài) để album trong studio chạy lời đúng đoạn. Link chia sẻ `/s/` và album công khai `/a/` chỉ có bài đã mở khoá nên không dùng đoạn nghe thử.
- Trò chuyện: bài trong tin nhắn trả link có chữ ký của chủ bài (`signChat` trong `index.ts`): đã thanh toán thì cả bài, chưa thì đoạn nghe thử.

## Tài khoản (thiết kế `ref/solsongs-v3.2.html`, làm 2026-12-06)

- Đăng nhập bằng mã 6 số gửi qua email (Gmail SMTP như email "bài hát đã xong"), không mật khẩu. Backend: `src/worker/auth.ts`, migration `0008_accounts.sql` (bảng `users`, `login_codes`, `sessions`, cột `orders.owner_email`).
  - Mã hết hạn sau 10 phút, sai 5 lần phải gửi lại, gửi lại cách nhau 30 giây, tối đa 10 mã/email/ngày. Mã và token phiên chỉ lưu hash.
  - Cookie `ss_sid` (HttpOnly, Secure, SameSite=Lax). "Ghi nhớ đăng nhập": 30 ngày; không tick: phiên trình duyệt, server giữ tối đa 1 ngày.
  - Local: `.dev.vars` có `DEV_LOGIN_CODES=1` thì API trả mã luôn (hiện ở "hộp thư demo" trong cửa sổ đăng nhập), không gửi email. **Không bao giờ đặt biến này trên production.** `?mock=1` cũng có hộp thư demo.
- Bắt đăng nhập ngay khi vào các màn bên trong (bảng hỏi, kết quả, album, tài khoản), như v3.2, khi `REQUIRE_LOGIN="1"`. Trang chủ và trang nghe `/s/`, `/a/` không cần.
- Tạo đơn bắt buộc đăng nhập, giới hạn bài/24 giờ mỗi tài khoản (`DAILY_ORDER_LIMIT`) **đang tắt** (= 0 từ 2026-12-07, trước là 10; đặt lại số > 0 để bật). Các API còn lại (mở khoá, tạo lại, acoustic, album, MV) cần đăng nhập. Đơn đã có chủ thì tài khoản khác không làm được.
- Quyền chủ đơn (từ 2026-12-17, migration `0009_order_owner_tokens`): mỗi đơn có `owner_token`, trình duyệt tạo đơn giữ trong localStorage và gửi qua header `X-Order-Token`; hoặc đăng nhập đúng email chủ đơn. Đơn tạo trước `OWNER_TOKEN_SINCE` (lúc chạy migration) có token sinh ngẫu nhiên không ai giữ, nên vẫn mở được bằng id như trước (`isOwner` trong `index.ts`).
- Không mở được bài (`NoAccess.tsx`, mockup `mockups/khong-mo-duoc-bai.html`): `GET /api/orders/:id` trả 404 khi không có đơn, 403 khi không phải chủ. `getOrder` ném `OrderAccessError`, `App` dừng hỏi lại và hiện màn "Chưa mở được" (chưa đăng nhập / tài khoản khác) hoặc "Không tìm thấy". Đăng nhập xong tự hỏi lại đơn. `getOrder` không có token vẫn gọi máy chủ (đơn cũ, chủ đơn đã đăng nhập). Thử bằng `?mock=1&order=mock403` / `mock404`.
- Gom bài: đăng nhập xong tự nhận mọi đơn chưa có chủ có email bảng hỏi trùng, và các bài đã tạo trên trình duyệt đó (danh sách id trong localStorage).
- Trang tài khoản (`AccountPage.tsx`, `?account=1`, thay trang "Bài hát của bạn" cũ): tab Bài hát đã mua / Bản nháp, thống kê, đổi tên, đăng xuất, nghe ngay trên thẻ (bản nháp giới hạn 40 giây), chép link, mở bài.
- CSS: `src/web/v32.css` sinh bởi `tools/gen_v32_css.py` từ ref (phần trò chuyện + tài khoản), selector bọc `.studio`, biến màu v3.2 đặt trên lớp `.v32`.
- Chưa có: xoá tài khoản.

## Trò chuyện (thiết kế `ref/solsongs-v3.2.html`, làm 2026-12-06)

- Người dùng tìm nhau bằng email chính xác (không gợi ý, không liệt kê), nhắn tin 1-1, thêm người thành nhóm (tối đa 20), gửi bài hát của chính mình, thả tim, xem lời, thấy ai "đang nghe". Backend `src/worker/chat.ts`, kiểu dữ liệu `src/shared/chat.ts`, migration `0009_chat.sql` (bảng `convs`, `conv_members`, `messages`, `hearts`, `listening`).
- Chưa có đẩy tin realtime: client hỏi lại server, cuộc đang mở 3 giây/lần, danh sách 5 giây khi cửa sổ mở, 20 giây khi đóng (để hiện số tin chưa đọc trên tab "Trò chuyện").
- "Đang nghe": phát bài trong cuộc trò chuyện thì báo nhịp 3 giây/lần, quá 8 giây không có nhịp thì hết.
- Bài gửi vào trò chuyện: bài đã mở khoá nghe cả bài, chưa mở khoá nghe thử 40 giây (khoá phía client như màn kết quả).
- Giới hạn 20 tin/phút/người, tin chữ tối đa 1000 ký tự. Người không có tài khoản: nút "Gửi lời mời tham gia" chỉ chép lời mời kèm link trang chủ để khách tự gửi qua Zalo/Messenger.
- UI: `Chat.tsx` (nút nổi `.fab` + cửa sổ `.cw`), tab "Trò chuyện" trên thanh trên, nút "Gửi vào trò chuyện" ở màn kết quả và thẻ bài trong trang tài khoản. Không hiện ở trang chủ và ở `?mock=1`.
- Bỏ so với v3.2: nút "Tạo 2 tài khoản thử" và các trả lời tự động của tài khoản thử.
- Chưa có: thông báo đẩy / email khi có tin mới, chặn hoặc báo cáo người dùng, xoá tin, rời nhóm.

## Studio "Hát lời của bạn" (thiết kế `ref/solsongs-v3.2.html`, làm 2026-12-06)

- Luồng vào: `?start=1` là màn "Bạn đã có lời bài hát chưa?" (2 cửa). Cửa "Hát lời của bạn" → `?start=own` (`OwnStudio.tsx`, 4 bước), cửa "Kể câu chuyện" → `?start=write` (bảng hỏi cũ `Wizard.tsx`). Chọn dịp/người nhận ở trang chủ thì vào thẳng `?start=write`. Bảng hỏi cũ bỏ nút chọn "Tôi đã có lời".
- 4 bước: lời (dán, tải .txt/.docx/.lrc, tự nhận điệp khúc, lời mẫu, tối thiểu 4 câu, bắt buộc tên bài) → phong cách (12 thể loại, 6 cảm xúc, tempo 56–140, nhạc cụ chính) → giọng ca sĩ mẫu (6 giọng) + tone (tự chọn theo quãng giọng hoặc chọn 1 trong 12 nốt, trưởng/thứ) → xem lại + email. Bấm "Phổ nhạc" coi như xác nhận quyền dùng lời (dòng pháp lý dưới nút).
- Dữ liệu: `Answers.studio` (`src/shared/studio.ts`: danh mục, `autoKey`, `studioError`) cùng `lyricsMode: 'own'`. Đơn studio không có người nhận/dịp (`brief.name = ''`); các màn hiện "Lời của bạn" thay cho "Dành tặng …".
- Worker: `validateStudio` + `directStudio` trong `pipeline.ts` đổi lựa chọn sang Style của Suno (thể loại, cảm xúc, nhạc cụ, chất giọng, `key of E major`, BPM). Chữ tiếng Anh gửi Suno chỉ nằm ở worker. Tạo lại / bản acoustic dùng cùng hàm.
- CSS: `src/web/v32studio.css` sinh bởi `tools/gen_v32_css.py` (phần "chung" → "chờ" của v3.2), bọc trong `.studio .v32s`.
- Bỏ so với v3.2: nút ▶ nghe mẫu giọng (v3.2 dùng synth trong trình duyệt). Màn chờ và kết quả giữ bản hiện có (2 bản Suno thật), không dùng bản phác thảo dựng trong trình duyệt của v3.2.
- Đã chạy thật local 1 đơn (Acoustic, Nam ấm áp, Mi trưởng): ra 2 bản, $0.08. Chưa nghe đánh giá Suno có theo đúng tone yêu cầu không.

## Quản trị `/admin` (chuyển từ v1 2026-12-23; đã mở trên solsong.ai cùng ngày)

- **Cấu trúc:** web `admin.html` + `src/web/admin/` (bundle riêng, CSS dưới `.admin`), API `src/worker/admin/` gắn ở `/api/admin`, vai trò và ma trận quyền ở `src/shared/admin.ts`, migration `0019_admin.sql`. `public/_headers` đặt CSP, chặn iframe và noindex cho `/admin`. Chạy dev thì mở `/admin.html`.
- **Cổng ngoài (Cloudflare Access):** ngoài máy dev (`APP_ENV` khác `local`), mọi `/api/admin/*` phải có JWT `Cf-Access-Jwt-Assertion` hợp lệ. Worker tự kiểm chữ ký theo JWKS của team, `aud`, `iss`, hạn (`src/worker/admin/access.ts`), nên vào thẳng `*.workers.dev` cũng bị chặn. Email Access phải trùng email nhân viên của phiên. Lượt bị chặn ghi `staff_audit` (perm `ACCESS`). Cần var/secret `CF_ACCESS_TEAM_DOMAIN` (vd `solyc.cloudflareaccess.com`) và `CF_ACCESS_AUD` (Application Audience tag).
- **v1 đăng nhập giả lập (từ 2026-12-23):** var `ADMIN_LOGIN_MOCK=true` và `APP_ENV=staging` thì `/admin` không cần Access hay mã, chọn vai trò là vào bằng tài khoản thử (`<vai trò>1|2@thu.invalid`, mỗi vai trò 2 người để thử luật hai người). Vì ai có link cũng vào được: API quản trị không gửi email nào và che mọi email thật. Bản chính không bật được (code kiểm `APP_ENV`). **Phải bỏ var này trước khi v1 dùng chung D1 với bản chính**; `tools/check_branch.mjs` chặn deploy nếu quên.
- **Đóng khi thiếu cấu hình:** ngoài `local`, thiếu `ADMIN_SECRET` (≥32 ký tự), SMTP hoặc hai biến Access thì mọi API admin trả 503.
- **Đăng nhập:** tài khoản nhân viên (bảng `staff`) tách khỏi khách. Cloudflare Access xác minh email, rồi vào thẳng mã TOTP bắt buộc (`POST /login/start` cấp vé theo email trong JWT; lần đầu quét QR). Sai tối đa 10 lần mỗi ngày, tải lại trang không tính lại. Mã email 6 số chỉ còn cho máy dev (`APP_ENV=local`, không có Access), hiện trên màn hình khi localhost + `DEV_LOGIN_CODES=1`. Phiên 8 giờ, tối đa 2 phiên mỗi người, cookie `__Host-ss_admin`. Khoá TOTP mã hoá bằng `ADMIN_SECRET`: đổi secret này thì mọi người phải đặt lại mã ứng dụng.
- **Quyền:** mỗi API tự gọi `need()`; vai trò và trạng thái đọc lại từ D1 mỗi request nên khoá hoặc thu hồi có hiệu lực ngay. Quyền `U` cần ủy quyền còn hạn. Mọi lượt ghi, lượt mở chi tiết và lượt bị từ chối vào `staff_audit` (trigger chặn sửa, xoá).
- **Vai trò AD (Quản trị cao nhất, 2026-12-23):** `scopeOf` cho AD mọi quyền, kể cả quyền `U` mà không cần ủy quyền hay trần tiền. Luật hai người so theo id nhân viên nên AD vẫn không tự duyệt việc mình lập, không tự gửi lệnh hoàn mình đã duyệt, không tự đổi hay khoá tài khoản mình. Nội dung khiếu nại vẫn phải nhận vụ mới mở được. Không cần migration. Tạo lúc đầu bằng `tools/admin_bootstrap.mjs --ad`, về sau mời như vai trò khác.
- **Không trả ra API:** câu chuyện, lời, tên bài, prompt, owner token. Email khách che bớt. Nội dung khiếu nại và ảnh chỉ mở cho người phụ trách.
- **Hai người:** người lập đề nghị hoàn không tự duyệt, người duyệt không tự gửi lệnh; sửa đề nghị thì phải duyệt lại. Nhân sự: QT lập, DH có ủy quyền A03 duyệt. Gỡ bài: RT lập, RT khác có C09 duyệt (nút trong email báo cáo vẫn chạy như cũ).
- **Hoàn VNPAY:** lệnh gửi đúng một lần. Cổng không trả lời rõ thì thành "chưa rõ", không gửi lại; TC xác nhận kèm bằng chứng mới thành "đã hoàn". Hai API cũ `/api/admin/payments/querydr` và `/refund` (khoá bằng `POC_PASSCODE`) đã bỏ.
- **Đang chạy trên solsong.ai:** migration `0018`–`0021` đã chạy trên D1 `songreel`. Ứng dụng Access "Solsong Admin (solsong.ai)" (tài khoản Cloudflare SOLYC) chặn `solsong.ai/admin*` và `solsong.ai/api/admin*`, chỉ cho từng email trong policy "Solsong admin - ba nhan vien" (hiện có 4 email); đăng nhập bằng mã một lần qua email (One-time PIN) hoặc tài khoản Cloudflare. `ADMIN_SECRET`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` đặt bằng secret của worker. AD, DH, QT đầu tiên tạo bằng `tools/admin_bootstrap.mjs`.
- **Thêm nhân viên:** mời trong `/admin` rồi thêm email đó vào policy Access ở trên; thiếu một trong hai thì không vào được. Thôi việc thì khoá trong `/admin` và xoá khỏi policy.
- **Địa chỉ `*.workers.dev`:** không qua cổng Access nên trang `/admin` (chỉ là khung đăng nhập) vẫn mở được, còn API trả 403 vì worker tự kiểm JWT.
- **Kiểm tra:** `node tools/admin_test.mjs` (Miniflare, dữ liệu giả, VNPAY giả, chặn mọi request ra ngoài). Thêm `--serve` để giữ server ở :8787 và xem giao diện.
- **Đủ 10 mục, đợt 1 (2026-12-25, mockup `mockups/admin-day-du.html`, chưa có trên `main`):**
  - Menu 10 mục khai ở `src/web/admin/nav.ts`; mỗi mục gồm một hoặc nhiều màn, link `#...` cũ giữ nguyên (`#system/bot` mở `#bot`). API mới: `customers.ts`, `make.ts`, `reports.ts`, `ai.ts` trong `src/worker/admin/`.
  - Migration `0022_admin_full.sql` chỉ THÊM: `users.ref/locked_at/locked_by/lock_reason`, bảng `api_spend`. **Phải chạy trước khi deploy.**
  - Khách: email, số điện thoại, tên người nhận và câu chuyện che sẵn; bấm Hiện mới trả (quyền U02) và ghi `staff_audit`. Tìm khách phải đúng cả email hoặc số. Khoá khách (U03) xoá phiên, chặn đăng nhập; bài đã mua và link chia sẻ giữ nguyên.
  - Đơn Video = có mua Video bạn hát hoặc Video ảnh, còn lại Music Only. Hạn giao `DUE_MIN`: bài hát 15 phút, video bạn hát 60 phút.
  - Kiểm duyệt: video bạn hát có đoạn máy đo nghi lệch (`suspect` trong `src/shared/singLab.ts`: miệng không khớp, hoặc từ 2 chỗ lệch từ 60 ms) dừng ở stage `review`. QV/VH giao luôn hoặc quay lại đúng các đoạn đó; sau 24 giờ không ai duyệt thì cron tự giao. Khách thấy "đang xem lại lần cuối". Sản phẩm khác vẫn giao thẳng.
  - Chi tiêu từng key: `src/worker/spend.ts` cộng mỗi lượt gọi vào `api_spend` theo ngày, nhà cung cấp, dấu vân tay key, loại việc. RunningHub là tiền họ trả về; OpenAI tính từ token và bảng giá trong `llm.ts` (đổi model thì sửa giá). Chỉ có số từ lúc deploy, lượt hỏng giữa chừng không tính. Mỗi site chỉ thấy key của mình. Dấu vân tay không trả ra API.
  - Lợi nhuận tạm tính = doanh thu − hoàn tiền − chi phí AI, tỷ giá `USD_VND` = 26.000.
  - v1 giả lập: tên khách, liên hệ, nội dung, video chờ duyệt đều che; không tìm được theo email; không cho bấm quay lại vì tốn tiền.
- **Đợt 2 (2026-12-25, chưa có trên `main`):**
  - Migration `0023_admin_full_2.sql` chỉ THÊM cột và bảng. **Phải chạy trước khi deploy**, nếu không danh sách đơn và `save()` của pipeline lỗi.
  - Xử lý đơn (`orders.ts`): Chạy lại (M03, chỉ đơn lỗi, tối đa 3 lần, chạy đúng bước hỏng, giữ chỗ trước khi gọi RunningHub), Tặng lượt tạo lại (M04, `orders.bonus_regens`, tối đa 5, gửi email; tổng lượt ở `regensMax()`), Huỷ (O10, QV). Huỷ đơn đã trả tiền chỉ lập đề nghị hoàn, vẫn qua luật hai người. Đơn đã giao đủ thì không huỷ được. Trên v1 giả lập nút Chạy lại bị chặn vì tốn tiền.
  - Đơn huỷ là `stage = 'failed'` kèm `cancelled_at`; `save()` không ghi đè đơn đã huỷ. Điều kiện `FAILED` đã loại đơn huỷ.
  - CSKH: chuyển vận hành làm lại đặt `orders.redo_at` (lọc "Cần làm lại"). Email đóng yêu cầu có link `/danh-gia/<token>` (`src/worker/rate.ts`, 30 ngày, GET không ghi điểm, chỉ POST mới ghi).
  - Lượt gọi: `logSpend(..., ms)` và `logFail()` ghi `api_calls` (nhóm lỗi, không ghi lỗi gốc hay prompt), giữ 100 ngày. Bài thử của watchdog không tính vào bảng này.
  - Lượt bot tự kiểm tra AI ghi `api_spend` với loại `probe` (từ 28/12/2026; trước đó nằm chung `llm`), vẫn tính vào ngân sách. Tab Ngân sách liệt kê từng khoản (`monthParts`) và ghi chú phần lệch khi sổ key mới bắt đầu giữa tháng.
  - Email giao bài chưa tới khách: `src/worker/admin/mail.ts` phân nhóm lý do và cho biết lỗi ở hộp thư gửi hay địa chỉ khách. Không trả lỗi gốc của Gmail ra ngoài. Lọc ở Đơn hàng bằng `f=mail`.
  - Tặng gói (quyền `M05`, Quản trị cao nhất và Trưởng vận hành): `POST /api/admin/orders/:id/gift-pack`, ghi bảng `product_gifts`. View `entitlements_all` gộp cả gói tặng (`payment_id = 'gift'`) nên mọi chỗ kiểm quyền tự nhận; không có giao dịch, không tính doanh thu. Chưa cho tặng Video bạn hát. **Migration `0026_product_gifts.sql` phải chạy trước khi deploy.**
  - Chi phí (`bills.ts`): nhập tay theo tháng (F09, TC), chia đều theo ngày vào lãi lỗ; phí cổng ước 1,1%. Đối soát đọc CSV trên trình duyệt (`src/shared/vnpayFile.ts`), chỉ gửi mã giao dịch và số tiền. **Tên cột tệp VNPAY thật chưa được thử.**
  - Ngân sách AI lưu chung cài đặt bot (`WatchSettings.budget`, mặc định 500 USD). Health có thêm 3 mục: `budget` (80%), `budget-full` (100%), `staff` (bất thường). Câu chữ riêng cho ba mục nằm trong watchdog nên cần `npm run deploy:watchdog` mới có.
  - Bất thường (`alerts.ts`): nước lạ, 10 khách trong 10 phút, sai mã 5 lần. Khoá phiên là đăng xuất, không khoá tài khoản. v1 giả lập không báo Telegram.
  - `staff_audit` có `old_value`, `new_value`; không ghi nội dung hay liên hệ của khách vào đó.
- **Đợt 3 chưa làm:** sửa giá, mẫu email, quy trình, chính sách hoàn, tỷ giá từ Admin.
- **Xoá bài và video (2026-12-25, chưa có trên `main`)**, mockup `mockups/admin-xoa-noi-dung.html`:
  - Migration `0024_admin_trash.sql` thêm bảng `trash`. **Phải chạy trước khi deploy** (danh sách đơn đọc bảng này).
  - Quyền O11, chỉ AD: danh sách đơn có ảnh bìa, tên bài; nghe, xem, xoá tối đa 50 đơn một lần. Vai trò khác không nhận trường `song`. Mỗi lần mở nghe, xem, xoá, khôi phục ghi `staff_audit`, không ghi tên bài.
  - `src/worker/trash.ts`: xoá cả bài đặt `stage = 'deleted'` (link nghe, link chia sẻ, media tắt ngay); xoá chỉ video thay `sing_video` bằng trạng thái đã xoá (giữ số lượt, chi phí) và bỏ `slideshow`, bản cũ nằm trong `trash.data`. Không xoá đơn đang tạo, đang quay hoặc đang chờ thanh toán. Đơn đã trả tiền phải gửi `paidOk`; tiền không tự hoàn.
  - `getRow` không trả đơn đã xoá; chỗ nào cần cả đơn đã xoá thì dùng `anyRow` (chỉ admin và thùng rác).
  - Quá 7 ngày `sweepTrash` (cron, mỗi 10 phút, 3 mục) xoá hẳn tệp và nội dung bằng `eraseOrders`, giữ dòng đơn, chi phí và giao dịch. Khách đã làm video mới thì không khôi phục đè, và lúc xoá hẳn giữ tệp của video mới.
  - v1 giả lập: mở tên bài, ảnh bìa, nghe và xem video như bản chính (ai có link admin v1 cũng xem được); tên, email, số điện thoại, câu chuyện của khách vẫn che; xoá và khôi phục thử được, không bao giờ xoá hẳn (`purge_at` NULL).
- **Chưa làm:** sự cố, số người xem trang, kết kỳ, báo cáo AI, chọn kỳ tuỳ ý. Khối chưa có nguồn ghi "Chưa có nguồn". Lịch giờ làm việc chưa chốt nên hạn khiếu nại tính giờ đồng hồ.
- **0021 và các view:** admin đọc `payment_items_all`, `entitlements_all` do `0021_sing_video.sql` tạo. Phần thanh toán của khách trên `main` vẫn dùng bảng gốc, trên `v1` thì dùng các view này.
- **Chỉ có ở v1, không có trên `main`:** nút báo cáo cho người nghe (trên `main` hàng chờ "Báo cáo bài hát" vì thế trống, bài bị gỡ chỉ báo không tìm thấy), thanh toán giả lập, đăng nhập giả lập. Trang `admin-huong-dan.html` có trong code của cả hai nhánh nhưng `tools/deploy.mjs` bỏ nó khỏi gói khi deploy bản chính, vì `workers.dev` không có Access chặn.
- **Chưa kiểm chứng:** gửi email thật (lời mời, trả lời khách), đăng nhập thật qua Access rồi TOTP, hoàn tiền với VNPAY sandbox thật.
- **Thanh toán giả lập (v1):** giao dịch mã `GIALAP…` hiện "Giao dịch giả lập (bản thử)", không tra soát, không hoàn.

## Xưng hô theo quan hệ (mockup `mockups/xung-ho.html`, 2026-12-22)

- Chương 1 của bảng hỏi: chọn quan hệ xong hiện khung hỏi phần chưa rõ (người ấy là anh/chị/em, người hát là bố/mẹ/cô/chú…), rồi chọn cặp xưng hô hoặc tự ghi. Bảng lựa chọn, kiểm tra dữ liệu dùng chung web và worker: `src/shared/address.ts`. Chọn quan hệ không còn tự nhảy sang chương 2.
- `Answers` thêm `relPath`, `you`, `me`. Đơn cũ hoặc trang web cũ không có thì vẫn dùng bảng `PRON`. Không cần migration.
- Worker (`src/worker/address.ts`): `relationText` ghi rõ quan hệ cho AI; `checkAddress` soát lời, sai cặp xưng hô thì vào lỗi của critic để AI viết lại (chỉ đơn có `you`). Giọng "Chọn giúp tôi" theo cách người hát xưng.
- Kiểm tra: `npx tsx tools/address_test.ts` (không tốn tiền), thêm `--ai` để viết lời thật 4 quan hệ (chỉ LLM). 2026-12-22: cả 4 bài không lỗi xưng hô ngay lượt đầu, dù lời kể dùng "mình".

## Báo cáo bài hát vi phạm (mockup `mockups/bao-cao-vi-pham.html`, 2026-12-21)

- Trang nghe `/s/…` và album `/a/…` có dòng "⚑ Báo cáo bài hát này" (`src/web/ReportSheet.tsx`). Lý do trong `src/shared/reports.ts`. Không cần đăng nhập; có Turnstile, mỗi IP tối đa 5 báo cáo/ngày, mỗi người chỉ tính một lần mỗi bài (IP lưu dạng băm).
- Server `src/worker/reports.ts`, migration `0018_song_reports.sql` (bảng `song_reports`; `orders.removed_at`, `removed_by`, `report_cleared_at`). `POST /api/reports`.
- Đủ `AUTO_HIDE_REPORTERS` (3) người khác nhau thì tự gỡ tạm khỏi link chia sẻ (`removed_by='auto'`). Đặt 0 để tắt.
- Email về `CLAIMS_EMAIL` (mặc định support@solsong.ai) kèm nút Nghe bài / Gỡ bài / Không vi phạm: link ký bằng owner token của đơn, hạn 30 ngày; GET chỉ hiện trang xác nhận, POST mới làm (máy quét link trong email không tự gỡ bài).
- Gỡ bài: `getByShareCode` và album bỏ bài đó (link, nhạc, mốc lời), `/api/s/:code` trả 410 `REMOVED` để trang hiện "Bài hát này không còn khả dụng". Chủ bài thấy nhãn "Đã gỡ khỏi link chia sẻ" (tài khoản, trang kết quả) và nhận email kèm lý do (khi team gỡ). Không xoá dữ liệu. "Không vi phạm" mở lại link và chỉ tính báo cáo mới từ lúc đó.

## Music Director (2026-12-21)

- `src/worker/director.ts`, prompt trong `prompts.ts` (`ANALYST_SYSTEM`, `DIRECTOR_SYSTEM`), theo skill `cam-suno-custom-director`. Gọi qua `askLlm` (việc `analyze`, `direct`).
- Bước 1, trước lượt viết lời đầu: phân tích câu chuyện (người hát, người nhận, cảm xúc, chi tiết riêng, thông điệp) → `brief.analysis`, đưa vào lời nhắn cho nhạc sĩ AI. Chạy một lần (`brief.analysisTried`).
- Bước 2, khi lời đạt (cả lời khách dán trong studio): AI chọn dòng nhạc con, nhạc cụ, nhịp, giọng, phối khí từng đoạn, exclude. Code ghép: thể loại khách chọn luôn đứng đầu, giữ mô tả giọng và exclude theo luật cũ, BPM trong ±8% (studio giữ đúng BPM và key), lọc tên nghệ sĩ và ký tự lạ. Phối khí gắn vào nhãn đoạn: `[Verse 1: spare felt piano]`. Kết quả lưu `brief.direction`; lượt tạo lại dùng lại. Bản acoustic giữ style acoustic cũ.
- AI lỗi ở bước nào thì bỏ bước đó, dùng bảng style cũ (`direct()`). Tắt hẳn: var `MUSIC_DIRECTOR=off`.
- Thử 2026-12-21: cột E trong trang nghe `/bao-cao/suno-ab-…`; mỗi bước AI khoảng 6–7 giây.

## Trang báo cáo nội bộ `/bao-cao/<slug>/` (2026-12-21)

- Worker đọc file từ KV `report/<slug>/...` (HTML, mp3...), có Range để tua nhạc, gắn `X-Robots-Tag: noindex`. File không nằm trong repo; slug dài ngẫu nhiên là chìa khoá, ai có link mới xem được.
- Tải lên: `wrangler kv bulk put <file.json> --binding BLOBS --remote` (mỗi mục `{key, value (base64), base64: true, metadata: {contentType}}`).
- Đang có: so sánh style Suno (3 thể loại × 4 cấu hình), slug `suno-ab-…` (link gửi riêng, không ghi ở đây).

## Gửi lại bài lỗi (2026-12-19)

- "Sửa thông tin" trên màn bài lỗi rồi gửi lại vẫn tạo đơn mới, nhưng web gửi kèm header `X-Replaces: <id đơn lỗi>`. Máy chủ ghi `replaced_by` cho đơn lỗi (chỉ đơn `failed` của chính tài khoản đó).
- Đơn có `replaced_by` không hiện trong tài khoản (`/api/me/songs`) và không tính vào giới hạn bài mỗi ngày. Dữ liệu vẫn giữ trong D1 để tra lỗi.
- Migration `0016_order_replaced.sql` ẩn luôn các đơn lỗi cũ đã có bài gửi lại sau đó (cùng tài khoản, cùng người nhận, dịp, kiểu lời).

## Video ảnh kỷ niệm (slideshow, mockup `mockups/slideshow.html`, đề xuất `docs/research/slideshow.md`, làm 2026-12-19)

- Mua thêm 99.000đ (`PRICES.slideshow`, sản phẩm `slideshow` trong VNPAY): ô chọn ở khung thanh toán hoặc dòng khoá trong thẻ "Đã mở khoá" (`paySlideshow` trong `App.tsx`, như karaoke). Migration `0017_slideshow.sql` thêm `slideshow` vào CHECK của `payment_items`/`entitlements` (dựng lại 2 bảng) và cột `orders.slideshow` (JSON trạng thái), `orders.slides_busy` (khoá).
- Khách tải 5–30 ảnh (chỉ ảnh, không nhận video). Trình duyệt thu về cạnh dài 1920 px JPEG (`slidesApi.ts` `preparePhoto`), lưu KV `slide/<order>/<pid>`. Chọn thứ tự (kéo thả hoặc nút), điểm chính mỗi ảnh, kiểu Dịu dàng / Sôi động / Polaroid, khung 9:16 hoặc 16:9, bật/tắt lời. Xem trước trên canvas (`slidePaint.ts`) dùng chung công thức với bản dựng (`src/shared/slideshow.ts`, bản Python ở `tools/modal/slides_render.py`; sửa một bên phải sửa bên kia).
- Mỗi bài 3 lần tạo video (`SLIDE_RENDERS`), tính theo bộ ảnh (`version`): làm thêm khung khác cho cùng bộ ảnh (`from`) không tính lượt, thử lại sau lỗi không tính lượt.
- Dựng trên Modal app `solsongs-slides` (`tools/modal/slides_app.py`, Pillow vẽ khung + ffmpeg libx264/AAC, lời karaoke bằng phụ đề ASS `\kf`). Worker đẩy file lên volume (`PUT /job/<id>/file/<name>`), gọi `render`, hỏi kết quả, kéo MP4 về KV theo phần 16 MB `slidemp4/<order>/<job>/<i>`, xoá job trên Modal. Các bước ở `src/worker/slideshow.ts` (`timing → uploading → rendering → saving → ready|failed`), đẩy tiếp khi khách mở trang (`GET /api/orders/:id/slides`) và cron (`sweepSlides`). Bước `timing` chờ đo mốc lời tối đa 8 phút. Xong thì gửi email 1 lần.
- MP4 phát qua `GET /api/slides/:id/video/<9x16|16x9>` (chữ ký 30 phút cho chủ đơn, hoặc `?share=<mã chia sẻ>`), hỗ trợ Range, `&dl=1` để tải. Trang người nhận (`Listen.tsx`) thay khung chữ chạy bằng video (tắt tiếng, chạy theo nhạc) và có nút tải MP4 khi chủ đơn bật "Hiện trên trang người nhận".
- Xoá dữ liệu cá nhân xoá luôn `slide/` và `slidemp4/` (`privacy.ts`).
- **Đã deploy 2026-12-19** (từ nhánh `claude/feat-photo-slideshow-a26326`, PR #58 chưa merge): Modal app `solsongs-slides` (`https://nduydung--solsongs-slides-api.us-east.modal.run`, var `SLIDES_URL` trong `wrangler.jsonc`, token `SVC_TOKEN`), migration `0017` đã chạy remote, worker `songreel-poc` version `dc6aadb9`. Phải merge PR #58 trước lần deploy sau từ `main`, không thì mất tính năng. Deploy lại app dựng: `modal deploy tools/modal/slides_app.py`.
- Đã thử: `?mock=1` hết luồng (mua → tải ảnh → xem trước → dựng → bản ngang → trang người nhận). Local thật 2026-12-19 với `modal serve` (bản dev): đơn mẫu, 6 ảnh, nhạc 192 s, Polaroid 9:16 → dựng ~2 phút 20 giây từ lúc bấm, MP4 8,9 MB, Range 206 đúng, tải về có tên file, link chia sẻ sai bị 403. Chưa thử: Safari/iPhone (HEIC, video), ảnh 30 tấm, đơn thật có đo mốc lời, email báo xong, `modal deploy`.


## Video bạn hát (lipsync, mockup `mockups/video-ban-hat.html`, làm 2026-12-22, chỉ trên v1)

- Mua thêm 499.000đ (`PRICES.sing`, sản phẩm `sing`). Khách tải 1 ảnh chân dung → AI soát ảnh → xác nhận hai ô về người trong ảnh → chọn 1 trong 11 phòng thu (`public/studio/`, chọn sẵn theo dịp tặng) và đoạn hát (tối đa 2 phút) → quay 3 góc máy → ghép với nhạc gốc. Quay lại 1 góc: 1 lần.
- **Model quay từ 2026-12-25: MiniMax H3 chính hãng; từ 2026-12-26 quay 768P thay cho 2K** (`minimax/hailuo-h3/multimodal-to-video`, `submitHailuoH3`). Model chỉ nhận đoạn 5–15 giây nên `planCuts` chia bài thành 8–12 clip, ba góc máy luân phiên (`angleOf`: đoạn i dùng góc i % 3), mọi clip quay cùng lúc. "Quay lại một góc" quay lại mọi đoạn của góc đó. Prompt `h3Prompt`: thân chung của người làm workflow, chỉ khác phần CAMERA theo góc. Độ phân giải lưu theo đơn (`shoot.res`, đơn mới lấy `H3_RES` trong `singVideo.ts`); đơn đã quay 2K không có `res`, quay lại góc vẫn 2K cho đồng cỡ. Giá 768P $0.077 mỗi giây, video 2 phút khoảng $9 (2K: $0.12, khoảng $15); mỗi đơn tối đa 30 lần gửi. RunningHub báo hết chỗ xếp hàng (`isBusyError`) thì chờ gửi lại, không tính là lỗi. Bước ghép tự chọn khung ra theo clip đầu: 768P (1344×768) ra 1280×720, 2K ra 2560×1440 (H.264 level 5.1, trần 10 Mb/s). **Deploy Modal `lipsync_app.py` trước rồi mới tới Worker** (bản Modal cũ chỉ nhận đúng 3 đoạn; bản mới vẫn nhận đơn cũ). Clip 768P mới thử thật 1 clip 15 giây ($1.155, 6–7 phút, miệng khớp, tiếng giữ nguyên, máy quay tự xoay nên prompt mới khoá máy chặt hơn).
- Đơn quay trước 2026-12-25 (`shoot.model` trống) quay lại vẫn dùng HappyWan với prompt cũ, vì đoạn dài tới 44 giây. Model cũ: `alibaba/happywan-standard/reference-to-video` trên RunningHub (`submitHappyWan`), 720p 16:9, tham chiếu **thẳng ảnh khách** + phòng thu + đoạn nhạc (từ 2026-12-23, bỏ bước vẽ tờ nhân vật, mockup `mockups/video-ban-hat-anh-khach.html`). Ba góc quay riêng nên lúc soát ảnh AI ghi luôn mô tả trang phục (`look`), `cameraPrompt` đưa cùng mô tả đó vào cả ba góc. Đơn cũ đã có tờ nhân vật (`shoot.sheet`) thì quay lại góc vẫn dùng tờ đó. Chưa có trong registry của kit, tham số theo tài liệu API 545792530. Prompt ở `src/worker/singerPrompts.ts`: **bí mật, chỉ import trong worker**.
- **Giọng hát khác ảnh (2026-12-26, mockup `mockups/video-canh-bao-giong.html`):** lúc soát ảnh AI đoán thêm giọng hợp với người trong ảnh (`presents`), so với `brief.voice`. Lệch thì khách phải chọn "Vẫn dùng ảnh này" mới xác nhận được (`voiceClash`, máy chủ cũng chặn). Song ca hoặc không đoán chắc thì không hỏi. Xem giao diện: `?mock=1&order=demo&clash=1`.
- Trạng thái: JSON ở `orders.sing_video`, khoá `sing_busy` (`src/worker/singVideo.ts`): `timing → prep → shoot → join → save (→ review) → ready|failed`, chạy từ `GET /api/orders/:id/sing` và cron `sweepSing`. Mọi thao tác ghi có điều kiện (`swap`) nên bấm đúp không quay 2 lần; `gen` tăng khi khách xoá để bỏ việc đang chạy. Mỗi góc tự thử lại tối đa 3 lần, cả đơn tối đa 9 lần gửi; lỗi rồi bấm thử lại thì giữ các góc đã xong.
- Chọn đoạn và chỗ đổi góc: `src/shared/singVideo.ts` (`planRange`, `planCuts`), cắt ở khoảng nghỉ giữa hai câu.
- Modal app riêng `solsongs-lipsync` (`tools/modal/lipsync_app.py`, var `LIPSYNC_URL`, token `SVC_TOKEN`): cắt nhạc, ghép thẳng 3 góc ở 24 hình/giây, tiếng chỉ lấy từ bài gốc, gắn logo Solsong kèm dòng "Tạo bằng AI" ở góc trái trên (`tools/modal/solsong-logo.png`).
  - Logo trong video dùng chung bộ nét ở `src/shared/brandLogo.ts`: `drawLogo` (canvas: xem trước video ảnh, phim ca nhạc), `assLogo` (video ảnh kỷ niệm dựng trên Modal). Khung dọc logo to khoảng 66% bề ngang (`logoAt` trong `slideshow.ts`, `drawBrand` trong `mvRender.ts`), khung ngang giữ cỡ nhỏ ở góc. Video bạn hát dùng ảnh `tools/modal/solsong-logo-2.png` vẽ từ cùng bộ nét. App Modal dùng chung cho solsong.ai và v1: chỉ worker gửi `logo: 2` mới dùng logo mới, không gửi thì vẫn logo cũ. **Phải `modal deploy tools/modal/lipsync_app.py` thì v1 mới có logo mới**; chưa deploy thì ghép vẫn chạy, chỉ là logo cũ.
- **Phát video trên iPhone (2026-12-24):** server phải trả đủ khoảng byte được xin, kể cả qua ranh giới phần 16 MB (`partsResponse`); bước ghép phải ghi `-r 24 -level 4.0`, thiếu thì file mang level 6.2. Link phát sống 30 phút, `OwnerVideo.tsx` tự xin link mới.
- **Trang Xưởng video** (`/xuong-video`, mockup `mockups/xuong-video.html`, code `src/web/lab/`, `src/worker/singLab.ts`, 2026-12-24): người làm workflow xem lại từng góc trước khi ghép, nghe cùng bài gốc hoặc tiếng model trả về, xem prompt, ảnh, đoạn nhạc, thời gian, tiền. Chỉ xem. Đây là chỗ duy nhất trả prompt ra ngoài worker, nên không dùng đăng nhập quản trị (v1 đang giả lập) mà vào bằng **link bí mật** `/xuong-video#k=<mã>`: mã ở KV `lab/key` (từ 24 ký tự), ai có link là vào, đổi mã thì link cũ hết tác dụng. Cách thứ hai: tài khoản Solsong (mã qua email) có trong KV `lab/emails`, mỗi email một dòng. Ghi bằng `npx wrangler kv key put lab/key --path <file> --namespace-id <BLOBS> --remote`. Không có cả hai thì không ai vào được. Đừng ghi mã vào repo.
- **Độ lệch tiếng** (`measure_sync` trong `lipsync_app.py`, đo lúc ghép, lưu ở `cams[i].clip.sync`): model có lúc tự hát lại dù prompt cấm, khi đó miệng khớp với tiếng khác và lệch khi ghép với bài gốc. Ngưỡng ở `src/shared/singLab.ts`. Đo 9 góc thật: 7 góc khớp, 1 góc tự hát lại, 1 góc trôi 80–120 ms. Chưa làm: tự quay lại góc lệch.
- Prompt mỗi lần quay lưu ở KV `singclip/<đơn>/prompt-<mã task>` (xoá cùng clip). Clip quay trước 2026-12-24 không có prompt, mã task và thời gian; trang dựng lại prompt từ bản hiện tại và ghi rõ.
- Migration `0021_sing_video.sql` chỉ THÊM: 2 cột, bảng `payment_items_ext` / `entitlements_ext` và view `payment_items_all` / `entitlements_all`. Sản phẩm mới ghi vào bảng `_ext` (hai bảng cũ có CHECK liệt kê sản phẩm); **code đọc sổ thanh toán và quyền phải dùng view `_all`**.
- Video mặc định không hiện cho người nhận; chủ bài bật thì trang `/s/` phát hình đúng đoạn, ngoài đoạn đó hiện khung chữ chạy.
- Ví RunningHub hết tiền: lần gửi đó không tính lượt, góc đang quay vẫn được chờ và giữ lại, khách thấy "Phòng quay đang tạm nghỉ". Video 2 phút cần ví còn khoảng $11.
- Kiểm tra: `node tools/sing_test.mjs` (trọn luồng, dịch vụ giả, ~10 giây). Giao diện: `?mock=1&order=demo`, trang người nhận `/s/demo1234?mock=1&sing=1&video=1`.
- **Gửi clip đi ghép** (2026-12-23): video 2 phút có 6 phần 16 MB, gửi mất hơn 30 giây nên bước chạy nền bị ngắt và trước đây lặp lại từ đầu mãi. Giờ `shoot.sent` ghi từng phần đã gửi, lượt sau gửi tiếp; mỗi lượt dừng gửi sau 15 giây. Đơn thật đầu tiên: quay 3 góc dài ~40 giây mất 36 phút, $15.6.
- **Quay thẳng từ ảnh, thử thật 2026-12-23** (gương mặt AI, ảnh chỉ có phần đầu, 3 góc × 5 giây, $1.95, chờ khoảng 5 phút): trang phục và tóc giống nhau ở cả 3 góc. Áo không có trong ảnh thì AI tự chọn một áo trơn. Chưa thử ảnh người thật, chưa thử 3 góc dài.
- **Kiểm tra ví trước khi quay** (`checkMoney` trong `singVideo.ts`): ví phải đủ cho phần chưa quay của video này cộng các video đang quay dở, dư $1. Thiếu thì trả 503, không gửi clip nào, không mất lượt, và gọi watchdog xem ví. Không hỏi được số dư thì vẫn cho quay. Giá ước tính ở `USD_PER_SEC` (H3 768P $0.077 mỗi giây, đo trên 1 clip; H3 2K $0.12, đo trên đơn thật 2026-12-25: 119 giây $14.28, chờ 14 phút).
- **Đã thử thật 2026-12-22** (gương mặt AI, bài 121 giây, đoạn 40 giây): 3 góc 23 + 8 + 9 giây hết $5.20, tức **$0.13 mỗi giây**; chờ 15 / 3 / 6 phút. Video đủ 2 phút ước $15.6, quay lại góc dài nhất thêm khoảng $5. Cắt và ghép qua Modal đã deploy: 39,96 giây hình trên 40 giây tiếng. Soát ảnh gọi thẳng OpenAI (`gpt-6.2-sol`, ~3 giây), lỗi mới qua proxy LLM của RunningHub (lúc thử proxy trả 502/504). Chưa thử: một lượt trọn vẹn qua web với đơn thật, đoạn 40 giây một góc, ảnh chụp thật, Safari/iPhone.

## "Giọng của tôi" (thiết kế `ref/solsongs-v3.4-v3.html` bước 3 studio, mockup `mockups/giong-cua-toi.html`, làm 2026-12-10)

- Nghiên cứu và số đo: `docs/research/giong-cua-toi.md`. Hướng làm: Suno hát như cũ, rồi đổi âm sắc sang giọng khách bằng Seed-VC (singing voice conversion) chạy trên Modal.
- Endpoint Modal: `tools/modal/svc_app.py` (app `solsongs-svc`, GPU L4, tối đa 4 container), URL trong `wrangler.jsonc` (`SVC_URL`), token là secret `SVC_TOKEN` (`.dev.vars` có sẵn; production phải `wrangler secret put SVC_TOKEN`). Thiếu `SVC_URL`/`SVC_TOKEN` thì không nhận mẫu giọng (503) và đơn bỏ qua bước đổi giọng. Deploy lại endpoint: `modal deploy tools/modal/svc_app.py`.
- UI (`MyVoice.tsx`, `voiceAnalyze.ts`): tab "🎙 Giọng của tôi" ở bước 3. Tick đồng ý rồi mới thu (micro, tối đa 45 s) hoặc tải file. Trình duyệt tự kiểm mẫu: ≥ 15 s, không vỡ tiếng, đủ to, ít ồn, đang hát. Hồ sơ giọng (quãng, âm sắc, đường cao độ) port từ thiết kế. Quãng giọng chọn giọng ca sĩ mẫu cùng giới (`presetFor`) cho Suno và tone tự động. Không cần đăng nhập.
- Dữ liệu: `Studio.mine = {sample, lo, hi, gender, type}`. Mẫu giọng tải lên lúc bấm "Phổ nhạc" (`POST /api/voice-sample`, cùng cổng mã truy cập như tạo đơn, ≤ 8 MB) → KV `vsample/<id>` 30 ngày. Sửa đơn lỗi thì dùng lại mẫu cũ.
- Worker (`myVoice.ts`): sau Suno, đơn có `mine` sang stage `voice`. Mẫu giọng đưa lên RunningHub (link https cho Modal tải), mỗi bản tách giọng (`mureka-ai/stem-song`), gửi Modal `{zipUrl, refUrl}`, hỏi kết quả mỗi lần `advance`/cron. Xong: bản ca sĩ AI chép sang `audio/<id>/<n>s` (`Take.singerUrl`), bản đã đổi giọng ghi đè `audio/<id>/<n>` nên nghe, chia sẻ, tải, karaoke, video lyric dùng luôn giọng khách. Zip tách giọng đưa sang bước đo mốc lời (`adoptStemZip`), khỏi tách lại. Lỗi / quá 12 phút: giữ bản ca sĩ AI, `voiceFailed` báo nhẹ ở kết quả. Trạng thái ở KV `voicejob/<id>`.
- Kết quả: nút "Giọng của tôi / Giọng ca sĩ AI" để so. Lượt tạo lại và bản acoustic chưa đổi giọng (vẫn giọng ca sĩ AI).
- **Trộn nhạc** (`tools/modal/svc_mix.py`, 2026-12-22): giữ beat stereo, bám độ to từng câu theo vocal Suno, EQ + nén + giảm xì, bè đôi hai bên, vang phòng, vocal lùi sau so với cân bằng của Suno. Seed-VC chỉ sáng bằng mẫu thu (mẫu 16 kHz thì mất hẳn trên 8 kHz), nên dải cao thiếu lấy từ vocal gốc. Thử trên máy: `python tools/modal/svc_mix.py <vocal đã đổi> <vocal gốc> <beat> <out.mp3>`.
  - Endpoint Modal dùng chung cho solsong.ai và v1: chỉ worker gửi `mixer: 2` mới dùng cách trộn này, không gửi thì vẫn trộn như cũ. **Phải `modal deploy tools/modal/svc_app.py` thì mới có tác dụng.** Bản Modal đang chạy (v3, 2026-12-22 11:32) đã có.
- Chi phí thêm mỗi đơn: tách giọng 2 × ~$0.06 + Modal 2 × ~$0.02–0.05. Thời gian thêm ~2–3 phút.
- Chưa làm: xoá mẫu giọng theo yêu cầu (KV tự hết hạn sau 30 ngày), đọc câu xác minh người thật (bản đầu cho tải file như v3.2), nhật ký đồng ý riêng (đơn lưu `answers` có mẫu giọng).

## Giao diện v3.6 (thiết kế `ref/solsongs-v3.6-full.html`, làm 2026-12-27)

- **Bảng hỏi còn 2 bước** (`Wizard.tsx`): "Người ấy & câu chuyện" (người nhận, xưng hô, tên, dịp, kỷ niệm, điều đặc biệt, lời nhắn) và "Giai điệu & trao gửi" (nhạc, giọng, xác minh email, gửi). Cạnh nút Tiếp theo có dòng báo mục đầu tiên còn thiếu (`missing()`, bản thiết kế không có).
- **Trang chủ:** chữ mới ở nút chính, đoạn mở đầu và tiêu đề "Bạn kể một chi tiết nhỏ"; khung cam `.h-say` dẫn vào tạo bài.
- **Album:** thẻ kính, tiêu đề chuyển màu, hover cam như bảng hỏi (CSS cuối `studio.css`, giới hạn trong `[data-step=album]`).
- **Hát lời của bạn:** nhãn "Tên bài hát", "Lời bài hát" về chữ thường (`.q2.plain`).

## Giao diện v3.5 (thiết kế `ref/solsongs-v3.5-full.html`, làm 2026-12-27)

- **Trang chủ:** nút chính nằm ngang dòng "sống lại." có sóng lan ra, khẩu hiệu cạnh logo sáng kiểu neon. CSS ở cuối `home.css`.
- **Bảng hỏi 8 chương còn 4 bước** (`Wizard.tsx`; v3.6 gộp tiếp còn 2): Người ấy & dịp tặng, Giai điệu, Câu chuyện, Trao gửi. Các mục cũ ghi "chương 8" là phần cuối của bước cuối, "chương 1" là phần đầu bước 1.
- **Dịp tự gõ:** ô "Không cần lý do" (`OCC_OWN`) khi chọn thành ô nhập, lưu ở `Answers.occText` (tối đa 60 ký tự, để trống vẫn được). Luôn lấy nhãn qua `occLabel()`. Worker kiểm độ dài, lọc từ cấm và bỏ dãy số dài. Test: `npx tsx tools/address_test.ts`.
- **Màn chờ có MV mẫu** (`public/home/mv-mau.mp4`, 1 MB, tắt tiếng sẵn): tải cả file rồi phát từ blob vì máy chủ tĩnh không trả Range (Safari cần). Dòng dưới video là bước đang chạy. Video hỏng hoặc đơn lỗi thì hiện danh sách agent như cũ. Bài xong thì giữ màn chờ thêm `WAIT_FADE_MS` cho video mờ dần.
- **Hát lời của bạn:** ô tải tệp nằm dưới ô lời, bỏ nút "Tự nhận đoạn & điệp khúc" và "Dùng lời mẫu". Tệp tải lên vẫn tự chia đoạn như trước.
- Khác bản thiết kế: giữ "Nghe thử miễn phí 2 bản" và "3 lần tạo nhạc" (thiết kế ghi 6 bản) vì khách chỉ nghe miễn phí 2 bản, 4 bản còn lại có sau khi mở khoá.

## Đăng nhập sau nghe thử (thiết kế `ref/solsongs-v3.4-full.html`, làm 2026-12-07)

- `solsongs-v3.4-full.html` là trang bọc 2 iframe base64. Đã giải ra `ref/solsongs-v3.4-v1.html` (trang chủ, câu chuyện, album) và `ref/solsongs-v3.4-v3.html` (lời của bạn, tài khoản, trò chuyện). `tools/gen_v32_css.py` giờ đọc `v3.4-v3`.
- Tạo bài luôn phải xác minh email (từ 2026-12-18, mockup `mockups/xac-minh-email-chuong-8.html`): chương 8 của bảng hỏi và bước 4 studio có ô email với nút "Gửi mã" và ô nhập mã 6 số (`EmailVerify.tsx`, dùng `/api/auth/code` + `/api/auth/verify`). Xác minh xong là đăng nhập; tài khoản mới lấy tên từ ô "Ký tên", không có thì phần trước @. `POST /api/orders` trả 401 nếu chưa đăng nhập và ghi đè `answers.email` bằng email tài khoản, nên email "bài hát đã xong" chỉ tới địa chỉ đã xác minh.
- Khi `REQUIRE_LOGIN="0"` (production hiện tại): các màn khác và nghe thử không bắt đăng nhập, nhưng tạo bài cần email đã xác minh.
- Màn kết quả: chưa đăng nhập nghe thử 40 giây mỗi bản, lời bị mờ. Hết 40 giây hoặc bấm "Đăng nhập để nghe trọn bài" thì mở cửa sổ đăng nhập (`Gate` có `kind`: `listen`, `pay`, `chat`, `acct`, nút ✕ và "Để sau"). Đăng nhập xong nghe trọn cả 2 bản và đọc đủ lời, bài được gom vào tài khoản theo id. Thanh toán bắt buộc đăng nhập trước.
- `publicError` trong `pipeline.ts`: khách chỉ thấy lỗi nội dung/lời; lỗi nhà cung cấp (hết tiền ví, lỗi mạng…) hiện "Hệ thống tạo nhạc đang tạm gián đoạn…". Lỗi gốc vẫn nằm trong D1. Màn chờ không hiện tên model.
- Đã bỏ mọi câu "Sửa miễn phí / Sửa đến khi ưng" (trang chủ, bảng hỏi, studio, màn kết quả). Tiêu đề trang chủ đổi theo v3.4.
- Tự nhận đoạn (`autoTag`, nay ở `src/shared/ownLyrics.ts`): lời đã có nhãn (kể cả nhãn trần như `Chorus`, `ĐK:`, `Verse 2`) thì giữ nguyên, chỉ đổi sang dạng `[..]`. Lời không có dòng trống thì chia 4 câu một đoạn rồi mới tìm điệp khúc. Tải tệp cũng qua hàm này, và dòng đầu là nhãn thì không bị lấy làm tên bài.
- `?mock=1` giờ coi như `REQUIRE_LOGIN="0"` để thử đúng luồng này.

## Tên, chủ sở hữu, chống bot (2026-12-18)
- Tên chính thức hiển thị cho khách: **Solsong** (web, email, tên người gửi, metadata file nhạc, video). Repo, worker `songreel-poc`, khoá lưu trữ (`solsongs_*`) giữ nguyên. Chuỗi `SolSongsPayment` gửi VNPAY giữ nguyên (mã kỹ thuật).
- Thời lượng bài hát ghi cho khách: khoảng 2 phút. Các câu "1–3 phút" là thời gian chờ xử lý, không phải độ dài bài.
- Chân trang + `/ve-chung-toi` (`src/web/Solyc.tsx`): thông tin Công ty TNHH Solyc Spaces, chép nguyên văn; logo SVG ở `public/brand/`.
- **Cloudflare Turnstile** (`src/worker/turnstile.ts`, `src/web/Turnstile.tsx`): widget "solsong" trên account SOLYC, domain solsong.ai + v1.solsong.ai, chế độ managed, chỉ hiện ô khi Cloudflare nghi ngờ. Bấm gửi khi Cloudflare chưa kiểm xong thì `take()` chờ mã tối đa 15 giây (nút hiện "Đang gửi…"); kiểm ngầm lỗi thì hiện ô ra; không tải được script (trình chặn quảng cáo, quá 10 giây) thì hiện dòng báo dưới nút.
  - Máy chủ kiểm header `X-Turnstile` ở `POST /api/auth/code` và `POST /api/orders`; sai trả 403.
  - Site key là var `TURNSTILE_SITE_KEY` (wrangler.jsonc); secret `TURNSTILE_SECRET` đặt bằng `wrangler secret put`. **Chưa có secret thì không kiểm** (và `/api/me` không gửi site key), nên deploy trước rồi đặt secret sau vẫn an toàn.
  - Local `.dev.vars` dùng khoá test của Cloudflare (luôn qua); secret thật cất ở `TURNSTILE_SECRET_PROD` trong `.dev.vars`.

## Trợ lý hỗ trợ khách (mockup `mockups/ho-tro-khach.html`, làm 2026-12-28)

- Trang chủ và khi chưa đăng nhập: nút "Hỗ trợ" góc phải (`SupportWidget`). Đã đăng nhập ở màn trong: ghim đầu cửa sổ Trò chuyện (`Chat.tsx`). Khung hỏi đáp chung: `SupportPane` trong `src/web/Support.tsx`. `?mock=1` có câu trả lời mẫu.
- API `GET/POST /api/support`, xử lý ở `src/worker/supportChat.ts`: chỉ lấy đơn, giao dịch, khiếu nại của tài khoản đang đăng nhập (10 bài, 15 giao dịch, 5 khiếu nại mới nhất). Thẻ giao dịch/bài hát và nội dung điền sẵn cho `/khieu-nai` do code dựng từ D1; AI chỉ chọn mã, mã không thuộc khách thì bỏ.
- Bot chỉ đọc. Không đưa cho AI: email, số Zalo, câu chuyện, lời bài, ảnh, tên nhà cung cấp, lý do lỗi nội bộ. Số thẻ, số điện thoại, email khách gõ vào bị che trước khi lưu và gửi (tên người và mã 6 số thì không).
- Bảng `support_messages`, `support_usage` (migration `0027_support_chat.sql`, **phải chạy trước khi deploy**). Giữ 30 ngày, cron dọn; có trong bản sao dữ liệu, xoá tài khoản, đổi email.
- Giới hạn mỗi ngày: đăng nhập 30 câu, chưa đăng nhập 10 (cookie `ss_help`), thêm trần 60 câu/IP. AI hỏng thì không trừ lượt.
- Tài liệu bot đọc: `src/content/support/*.md`, nhúng vào worker qua `rules` trong `wrangler.jsonc`. Giá viết `{{song}}`, `{{download}}`…, điền từ `PRICES`. **Đổi tính năng, giá, thời hạn thì sửa cả ở đây.** Tài liệu dài lên thì chọn đoạn trong `loadDocs`.
- Luật trả lời: `src/worker/support.ts`. Model `gpt-6.1-terra` mức `low` (việc `support` trong `llm.ts`), dự phòng RunningHub Sol saver. Chi tiêu ghi riêng dòng "Trợ lý hỗ trợ khách" trong admin. Lý do chọn: `docs/research/support-bot.md`.
- Kiểm tra: `node tools/support_test.mjs` (AI giả, miễn phí); thêm `--serve` để mở app với khách giả và **AI thật**. Sửa luật hay tài liệu thì chạy `npx tsx tools/bench_support.ts terra` (khoảng $0.05).
- **Trước khi lên solsong.ai:** chính sách bảo mật phải thêm việc tin nhắn hỗ trợ và tình trạng đơn được gửi tới dịch vụ AI.

## Tạo bài trong khung chat (mockup `mockups/tao-bai-trong-chat.html`, làm 2026-12-28)

- Nút "Tạo bài hát cùng mình" trong khung hỗ trợ: người nhận, dịp → xưng hô, tên → kỷ niệm → hỏi thêm tối đa 2 câu → 3 hướng bài → giọng → xem lại, sửa từng dòng → tạo và nghe thử ngay trong chat. Hỏi chuyện khác giữa chừng thì trợ lý trả lời rồi quay lại bước đang dở. "Điền mẫu" mở bảng hỏi đã điền sẵn.
- Web: `src/web/Compose.tsx` (luồng, `useCompose`), vẽ trong `Support.tsx`. Bước tiếp theo do code quyết định: `nextStep` trong `src/shared/compose.ts`. Bản nháp nằm ở `sessionStorage`, **server không lưu câu chuyện** cho tới khi khách bấm tạo; đơn vẫn đi qua `POST /api/orders` như bảng hỏi.
- API `POST /api/support/compose` (`src/worker/compose.ts`): `read` đọc câu khách gõ bằng Terra, `story` hỏi thêm và gợi ý hướng bằng Sol. Prompt: `src/worker/composePrompts.ts`. Đoạn kể dài không có dấu hỏi thì không gọi `read`.
- Giới hạn mỗi ngày, tính riêng với câu hỏi hỗ trợ (`support_usage`, khoá `tao:`): đăng nhập 60 lượt, khách lạ 25, mỗi IP 150. Mỗi bài tối đa 3 lần gợi ý. Chi tiêu ghi dòng "Gợi ý khi tạo bài trong chat".
- Hướng đã chọn lưu ở `answers.angle`, đi vào bước phân tích và viết lời (`angleText` trong `prompts.ts`). Đổi người nhận thì bỏ hướng cũ. Không cần migration.
- Kiểm tra: `node tools/support_test.mjs`; sửa prompt thì chạy `npx tsx tools/bench_compose.ts read` và `story` (AI thật, mỗi phần dưới $0.1).
- **Trước khi lên solsong.ai:** chính sách bảo mật phải nói cả việc lời kể trong chat được gửi tới dịch vụ AI, kể cả khi khách chưa đăng nhập.

## Khiếu nại `/khieu-nai` (mockup `mockups/khieu-nai.html`, làm 2026-12-18)
- Web `src/web/Claim.tsx`, danh sách loại/vấn đề dùng chung `src/shared/claims.ts`, máy chủ `src/worker/claims.ts`, bảng `claims` (migration `0014_claims.sql`).
- `POST /api/claims` (multipart: `data` JSON + tối đa 3 ảnh `files`, mỗi ảnh 5 MB): kiểm Turnstile, tối đa 5 khiếu nại/email/ngày. Đã đăng nhập thì email lấy từ tài khoản.
- Ảnh lưu KV `BLOBS` khoá `claim/<id>/<n>`; email nội bộ có link `/api/claims/<id>/files/<n>?k=<file_token>`, hết hạn sau 180 ngày.
- Mã khiếu nại `KN-YYMMDD-XXXX` (giờ VN). Sau khi lưu gửi 2 email: báo về `CLAIMS_EMAIL` (mặc định support@solsong.ai, Reply-To là email khách) và xác nhận cho khách (Reply-To là hộp nhận đó). Trạng thái gửi ở cột `notify_status`, `ack_status`; local không có SMTP thì `skipped`.
- `?loai=ban-quyen` mở sẵn loại bản quyền. Link "Khiếu nại" ở chân trang chủ và dải mỏng.
- Thời hạn theo chính sách khiếu nại: phản hồi khoảng 12 giờ làm việc, tối đa 72 giờ làm việc.

## Chính sách `/chinh-sach/<slug>` (làm 2026-12-18)
- 7 văn bản công ty gửi (`ref/Solsong terms/*-v2.md`) chép nguyên văn vào `src/content/policies/*.md`, web nhúng bằng `?raw` (`src/web/policies.ts`, `Policy.tsx`). Sửa chính sách = sửa file .md rồi deploy.
- Slug: `chinh-sach-website`, `dieu-kien-dich-vu`, `chinh-sach-bao-mat`, `chinh-sach-gia`, `chinh-sach-thanh-toan`, `cung-cap-dich-vu-va-hoan-tien`, `giai-quyet-khieu-nai`. `/chinh-sach` mở trang đầu.
- Chân trang chủ có cột "Chính sách"; dải mỏng có "Điều khoản", "Bảo mật"; dòng "Bằng việc tiếp tục…" ở bảng hỏi và studio lời có link.
- Chính sách ghi tài khoản không hoạt động bị xoá sau không quá 12 tháng, nhà cung cấp AI là Suno, Higgsfield, ChatGPT. Phần dữ liệu cá nhân phải khớp các con số này.

## Dữ liệu cá nhân (mockup `mockups/du-lieu-ca-nhan.html`, làm 2026-12-18)
- Máy chủ `src/worker/privacy.ts`, hằng số dùng chung `src/shared/privacy.ts`, migration `0015_privacy.sql` (cột mới ở `users`; bảng `consents`, `profile_log`, `action_codes`, `data_exports`). Zip ghi bằng `src/worker/zipWrite.ts` (store, luồng từng file).
- Web: tab "Dữ liệu & quyền riêng tư" trong trang tài khoản (`Privacy.tsx`, mở thẳng bằng `?account=privacy`), dải đỏ khi chờ xoá, hộp đồng ý cho tài khoản cũ (`TermsPrompt`), ô đồng ý khi tạo tài khoản ở `Gate` và `EmailVerify`.
- Đồng ý: tài khoản mới bắt buộc tích ô (`accept`), lưu vào `consents` kèm IP, trình duyệt, phiên bản `TERMS_VERSION` (= ngày cập nhật chính sách). Đổi chính sách thì tăng `TERMS_VERSION`, mọi người phải đồng ý lại một lần.
- Đổi email, tải dữ liệu, xoá tài khoản cần mã 6 số (`/api/privacy/code`, đổi email thì mã gửi tới email mới). Đổi email chuyển mọi dữ liệu sang email mới trong một batch và báo cho email cũ.
- Tải dữ liệu: 1 lần/ngày; zip tạo khi bấm link, không lưu file; link `/api/privacy/export/<id>?k=<token>` sống 72 giờ, gửi qua email. Có nhạc các bài đã mua.
- Xoá tài khoản: chờ 30 ngày (`users.delete_at`), trong lúc chờ link chia sẻ/album ngừng phát và không tạo được bài; đăng nhập lại bấm huỷ được. Hết hạn thì cron xoá file KV, tin nhắn, hồ sơ; đơn có giao dịch giữ dòng nhưng xoá nội dung (`stage = 'deleted'`), khiếu nại bỏ thông tin liên lạc.
- Không hoạt động 12 tháng (đăng nhập hoặc dùng phiên, ghi `last_seen_at` tối đa 1 lần/ngày): nhắc trước 30 và 7 ngày, rồi xoá như trên. Cron chạy phần này ở phút chia hết cho 10.
- Local (`DEV_LOGIN_CODES=1`) không gửi email; mã hiện ở "hộp thư demo".

## Chạy và deploy

```bash
npm install
npm run dev            # Vite :5180, proxy /api -> wrangler dev :8787
npm run dev:worker     # wrangler dev (doc .dev.vars)
CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709 npm run deploy:staging   # v1.solsong.ai, tu nhanh v1
git checkout main && CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709 npm run deploy   # solsong.ai, chi ban da duyet
CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709 npm run deploy:watchdog   # watchdog (xem duoi)
```

## Watchdog (theo dõi solsong.ai và v1.solsong.ai)

Worker riêng `solsongs-watchdog` (`src/watchdog/`, `wrangler.watchdog.jsonc`), tách khỏi web nên web sập vẫn báo được. Chạy mỗi phút.

- **Báo ở đâu:** v1 báo trong `/admin`: dải đỏ/vàng ở trang chủ và trang **Tình trạng hệ thống** (`#system`, quyền R02: DH, QT, QV, VH, AD), mockup `mockups/tinh-trang-he-thong.html`. Watchdog lập bảng rồi gửi qua `Health.report`, web giữ trong KV `health/board`; im quá 15 phút thì admin báo mất tín hiệu. Web sập thì admin cũng không mở được, nên bản live cần thêm nhóm Telegram.
- **Nhóm Telegram** (`src/watchdog/telegram.ts`): mặc định tin đỏ có chuông, tin khác gửi im lặng. Lệnh `/tinhtrang`, `/donloi`, `/homnay`, `/sodu`, `/openai`, `/napopenai`, `/banmoi`, `/khacnhau`, `/kiemtra` (danh sách ở `COMMANDS`; thêm lệnh thì deploy watchdog, menu trong nhóm tự cập nhật). `/donloi`, `/homnay`, `/banmoi` hỏi thẳng worker web qua `Health`, nên deploy web trước; không trả email hay nội dung của khách. Nút **Tôi xử lý** ghi tên người nhận (hiện cả trong admin) và ngừng nhắc lại lỗi đó. Chỉ trả lời đúng nhóm đã nối; không deploy hay đổi key được từ nhóm. Telegram gọi vào `https://solsongs-watchdog.quan-dv.workers.dev/telegram`, có mã bí mật suy từ token. Nhóm bật Topics và bot là admin thì mỗi bản một chủ đề.
- **Nội dung tin lỗi** (`src/watchdog/alert.ts`): tin đỏ gồm nguyên nhân, ảnh hưởng, việc cần làm, giờ phát hiện, kèm nút mở trang nạp tiền và trang tình trạng. Thêm mục kiểm tra mới thì thêm một dòng trong `RULES` (thứ tự trong bảng là mức nặng, mục đứng trước quyết định dòng đầu của tin). Tin vàng chỉ có danh sách và việc nên làm.
- **`/khacnhau`** (`src/worker/compare.ts`) đọc thẳng bảng so sánh v1 với bản chính ở trang báo cáo nội bộ (KV `report/v1-khac-ban-chinh-…/index.html`), nên sửa bảng là lệnh trả lời theo ngay, không phải deploy. Không tính từ git được: nhiều phần lên `main` bằng PR riêng nên lịch sử hai nhánh không khớp. Mỗi lần sửa bảng phải đổi `<meta name="sha">` thành 7 ký tự đầu của commit v1 mà bảng đã tính tới: bot dựa vào đó để cảnh báo thay đổi nào lên v1 sau khi sửa bảng. Phần `main` có mà v1 chưa nhận chỉ tính lúc deploy v1. Giữ nguyên cấu trúc hàng của bảng (`<th scope="row">` rồi bản chính, v1).
- **Tin bản mới** (`src/watchdog/release.ts`): kể từng PR từ bản đang chạy trước đó tới bản này. `tools/deploy.mjs` đọc 30 lần merge gần nhất (`tools/release_notes.mjs`, cần `gh` đăng nhập) rồi ghi KV `release/notes` trước khi deploy. Nội dung là tên PR và các gạch đầu dòng trong mục **Có gì** của PR, tối đa 5 dòng mỗi PR, nên viết mục đó cho người không làm code cũng hiểu. `/banmoi` hiện lại danh sách này. Quay về bản cũ hoặc không đọc được PR thì chỉ báo tên bản.
- **Cài đặt bot** (`#system/bot`, mockup `mockups/cai-dat-bot.html`, kiểu và mặc định ở `src/shared/watchSettings.ts`): loại tin nào gửi, loại nào có chuông, bao lâu nhắc lại, tin tình trạng định kỳ (mặc định mỗi giờ), bản tin tổng kết ngày (8:00), giờ yên, ngưỡng ví, giờ tạo bài thử, nút gửi tin thử, nút mở nhóm. Nút mở nhóm cần bot là quản trị viên nhóm có quyền mời người dùng; link do bot tạo, người ngoài bấm vào phải được duyệt. Xem cần quyền R02, sửa cần R03 (QT, AD), mỗi lần sửa ghi nhật ký. Lưu ở KV `health/settings`; watchdog đọc mỗi phút qua `Health.plan`, web sập thì dùng bản đã nhớ. Tin lỗi không tắt được. Token và nhóm không nằm trong admin. Trên v1 (đăng nhập giả lập, ai cũng vào được) thì cài đặt chỉ để xem thử: lưu ở `health/settings-demo`, bot thật không đọc, nút gửi tin thử không gửi. Bot của v1 vì vậy chạy theo giá trị mặc định trong code.
- **Nối nhóm:** tạo bot ở @BotFather, thêm vào nhóm, chạy `npm run telegram` (nhập token ẩn, tự tìm nhóm, gửi tin thử rồi lưu secret `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`). Phải deploy watchdog trước.

| Kiểm tra | Nhịp | Gồm |
|---|---|---|
| Từ ngoài như khách (`web.ts`) | 5 phút | trang chủ và file giao diện, đăng nhập, trang nghe và phát nhạc, thanh toán, trang quản trị |
| Database, KV, cổng VNPAY | 5 phút | đọc thử; mở trang trả tiền của VNPAY không kèm đơn (không tạo giao dịch), báo đỏ khi không kết nối được hoặc lỗi 5xx. v1 thanh toán giả lập nên bỏ qua |
| Key | 30 phút | Gmail (cron của web tự đăng nhập rồi thoát, 15 phút một lần, ghi KV `health/mail`, bot đọc kết quả đó: `sweepMail` trong `health.ts`; vừa deploy mà cron chưa kịp thử thì bot giữ kết quả cũ và xem lại sau 2 phút, không tự đăng nhập vì Google có thể từ chối riêng chỗ của bot), ví RunningHub (mặc định vàng dưới $45, đỏ dưới $15 vì một video bạn hát 2 phút tốn ~$14; xem ngay trong ~1 phút khi web vừa dừng một video vì thiếu tiền, `src/worker/wallet.ts`), Turnstile |
| LLM | 30 phút | gọi thử một câu ngắn qua RunningHub và OpenAI. Hỏng một đường thì báo vàng, hỏng cả hai thì báo đỏ |
| Đơn | 30 phút | đơn hỏng trong 1 giờ (trừ nội dung bị từ chối), video bạn hát quay hỏng trong 1 giờ, đơn chạy quá 30 phút, email bài xong gửi hỏng trong 7 ngày, giao dịch VNPAY báo thành công quá 10 phút mà đơn chưa ghi đã trả (`pay-lost`, đọc `vnpay_logs`) |
| Modal | 6 giờ | 3 app còn sống, đúng token. Thưa vì mỗi lần gọi là đánh thức máy, tính tiền ~5 phút |
| Bài hát thử | mỗi ngày, mặc định 7:00 | tạo thật từ lời tới email (~$0,13), email về chính hộp thư gửi, xong thì xoá đơn. Ví cạn thì hoãn tới khi nạp |

- **Báo khi nào:** lỗi lặp lại ở lần kiểm tra sau (~2 phút) mới báo; ví, đơn hỏng, bài thử thì báo ngay. Hết lỗi báo một lần. Còn lỗi thì nhắc lại, mặc định sau 6 giờ (vàng: 1 ngày).
- **Có bản mới hoặc đổi secret:** nhận ra qua `version_metadata` (binding `CF_VERSION`), kiểm tra hết ngay và nhắn kết quả. Tên người deploy và commit lấy từ tag do `tools/deploy.mjs` ghi, nên luôn deploy bằng `npm run deploy…`.
- **Phần tự kiểm tra** nằm trong worker web: entrypoint `Health` (`src/worker/health.ts`), chỉ gọi được qua service binding, không có đường công khai, không trả khóa, email khách hay lỗi gốc.
- **Trạng thái** lưu trong Durable Object `Watch`. Xem trực tiếp: `npx wrangler tail --config wrangler.watchdog.jsonc`.
- **Cài lần đầu:** deploy worker web trước (phải có `Health`), rồi `npm run deploy:watchdog`. Chưa nối Telegram thì chỉ báo trong admin và log.
- **Hai bản theo dõi** (`TARGETS` trong `src/watchdog/index.ts`): `live` (binding `LIVE`, worker `songreel-poc`) và `v1` (binding `V1`, worker `songreel-staging`). Mỗi bản một Durable Object, nên lỗi, cài đặt, tin định kỳ và bài hát thử tách riêng; tin nào cũng ghi tên bản. Lệnh trong nhóm trả lời cho cả hai, live đứng trước; `/khacnhau` chỉ v1 trả lời. Cài đặt bot của live sửa ở `solsong.ai/admin#system/bot`, còn ở v1 chỉ là giả lập. Bản được theo dõi phải deploy trước watchdog, vì thiếu entrypoint `Health` thì không gắn được binding.
- **Không phát hiện được:** khách trả tiền xong đóng trang luôn mà IPN cũng không tới (cần `VNPAY_QUERY_URL` để tự tra soát); Cloudflare sập toàn bộ (watchdog cũng nằm ở đó); số dư Modal, chỉ biết khi đã cạn.
- **Số dư OpenAI là ước tính** (`src/watchdog/openaiWallet.ts`), vì OpenAI không có API trả số dư: người trong nhóm gõ `/openai 12.5` (số đang thấy ở trang Billing) hoặc `/napopenai 50` (vừa nạp), bot trừ dần chi tiêu app tự ghi trong `api_spend` của cả live và v1 (`Health.openaiSpend`). Báo vàng khi còn dưới $5 hoặc không đủ 5 ngày theo mức tiêu 7 ngày gần đây. Ví dùng chung nên chỉ Watch của `live` giữ và báo. Chi tiêu gộp theo dấu vân tay key, nên v1 và live phải dùng key OpenAI khác nhau. Lượt gọi hỏng giữa chừng và tiền tiêu ngoài app không được tính: thỉnh thoảng nhập lại số thật. **Thứ tự deploy:** web v1 và web live trước (cần `openaiSpend`), rồi mới watchdog.
- Test: `node tools/watchdog_test.mjs` (Miniflare, dịch vụ giả, không tốn tiền).

### Đổi key

Luôn dùng `npm run key -- <TÊN_KEY> <v1|live>`: nhập key ẩn, **thử key mới trước**, chạy được mới ghi đè key cũ. Thử được: `SMTP_GMAIL_APP_PASSWORD`, `RUNNINGHUB_API_KEY`, `OPENAI_API_KEY`, `TURNSTILE_SECRET`. Không gõ thẳng `wrangler secret put` cho các key này. Riêng Gmail: lệnh chỉ lưu mật khẩu, đổi hộp thư phải đặt thêm `SMTP_GMAIL_USER` (`docs/GMAIL.md` mục 4).

## Công cụ (`tools/`)

- `suno_test.py`: gọi thử Suno trực tiếp, tải mp3 về `out/suno/`.
- `llm_test.ts` (đường gọi, dự phòng, hạn giờ), `lyrics_flow_test.mjs` (đơn mới, AI hỏng rồi sống lại, viết lời mới): API giả, không tốn tiền.
- `bench_llm.ts`: benchmark cả chuỗi LLM của một bài (phân tích, viết lời, phối nhạc) bằng code của worker; kết quả và phương án chuyển sang GPT-6.2 Sol ở `docs/research/llm-sol.md`.
- `bench_lyrics.py`: benchmark viết lời nhiều model, xuất JSON + HTML vào `out/bench/`.
- `align_check.ts`: kiểm tra căn lời và chia shot trên 1 kết quả Whisper.
- `sq_check.ts`: kiểm tra gom beat thành SQ (không gọi API).
- `assemble_timeline.py <base> <mv-id> [out.mp4]`: ghép MV từ `timeline.json` bằng ffmpeg (cắt thẳng, có nhạc, chưa có phụ đề). Không tốn tiền.
- `lyric_whisper_bench.py`: so Whisper `large-v2` trên Modal với `whisper-1` trên cùng giọng tách (app Modal tạm, OpenAI tối đa $0.30). Cách chạy ở đầu file. Sau 2027-02-26 phần `whisper-1` không chạy được nữa.
- `lyric_sync_bench.py <base> <order-id>...`: thử các cách đo mốc lời trên bài thật (tách giọng, OpenAI và Cloudflare Whisper), lưu `out/lyric-bench/` (~$0.07/bài). So kết quả: `node --experimental-strip-types tools/lyric_sync_compare.ts out/lyric-bench`.

## Việc tiếp theo (cập nhật 2026-11-23 chiều)
- Sau khi nạp ví: tạo 2 đến 3 bài thật, đo độ dài xem có dưới 1:30 không. Nếu Suno vẫn ra dài thì cân nhắc đo độ dài mp3 ở server và cho Suno làm lại.

- **Ví RunningHub hết tiền** (lỗi `Insufficient balance`): nạp xong mới dựng được MV hay tạo bài mới. MV giờ dừng với dòng "Ví RunningHub hết tiền…".
- **Prompt director v2 chưa thử thật** vì ví hết tiền. Nạp tiền xong thì chạy `python tools/e2e_mv.py http://127.0.0.1:8787 9a7f9b2a1f8a amateur 9:16` (khoảng $2) và xem storyboard:
  - có cảnh hồi tưởng cho lời "ngày xưa/hồi bé" không;
  - có 3–5 bối cảnh không;
  - cỡ cảnh có đa dạng không.
- **"Phân cảnh có vấn đề"** (góp ý của anh Hà, 09:56): chưa rõ ý. Hiện mỗi câu hát là một cảnh khoảng 5–6 giây; nếu ý là cắt quá đều thì có thể ghép 2 câu thành một cảnh ở verse. Hỏi lại anh Hà trước khi sửa.
- MV Pro `2cce065f6a91` của anh Hà: cảnh cuối bị RunningHub từ chối lúc gửi quay clip (chưa rõ lý do; từ bản này lỗi được lưu vào `clipError` của cảnh).

## Mốc lời đo thật (`lyricSync.ts`, làm ngày 2026-12-05)

**Cách làm** (dùng cho trang nghe, video lyric, MV):
1. Tách giọng: RunningHub `mureka-ai/stem-song`, model `audio-separation-1` (~30s, $0.06). Không dùng `audio-separation-2` ($0.70, không hơn).
2. Kết quả là zip ~100 MB. Worker đọc riêng `vocals.wav` bằng HTTP Range (`zipRange.ts`, COS của RunningHub có hỗ trợ), giải nén `deflate-raw`, hạ về 16 kHz mono (`wav.ts`, lọc FIR; bản lọc trung bình đơn giản làm OpenAI căn kém hơn).
3. Gửi giọng tách cho Whisper `large-v2` trên Modal (`slides_app.py`, `POST /listen`, GPU T4, hết T4 thì L4, `faster-whisper`), kèm lời bài làm gợi ý. Việc chạy bất đồng bộ: worker chờ tối đa 20 giây, chưa xong thì lưu mã việc (`hear`) và lượt cron sau hỏi tiếp; quá 5 phút thì bỏ. Sau đó Cloudflare `@cf/openai/whisper` (không gợi ý) nghe cùng file. Căn lời từng bên bằng `align.ts`, lấy bên căn được nhiều câu hơn (bằng nhau thì Modal). Modal hỏng thì còn Cloudflare. Cần `SLIDES_URL` và `SVC_TOKEN`.
4. RunningHub tách lỗi 2 lần (hay gặp "model busy"): tách bằng Demucs trên Modal (`slides_app.py`, `POST /stem`, GPU T4, `modalStem`) rồi làm tiếp bước 3. Cần `SLIDES_URL` và `SVC_TOKEN`.
5. Hỏng hết thì trả null, nơi gọi dùng mốc ước lượng (lệch 5–15 giây, đo trên 4 bài). Sau 30 phút có người mở lại thì đo lại, tối đa 3 đợt; bản hỏng từ trước cũng được đo lại.
- **Câu không ai hát và chữ bịa** (2026-12-26): Suno hay bỏ hẳn một đoạn lời, còn Whisper hay bịa chữ khi gặp đoạn im dài. `alignLyrics` có `voice` thì bỏ chữ nghe được ở chỗ không có giọng (`voice.sung`) và bỏ khỏi kết quả câu không được hát, nên số câu trả về có thể ít hơn lời bài. Lượt đầu nghe ra dưới 80% lời bài (`heard_share` trong `slides_app.py`) thì Modal nghe lại riêng các đoạn có giọng (`voice.pieces`, tối đa 28 giây) ngay trong cùng việc, trả về ở trường `again`. Thử thật trên một bài hỏng: 0/18 câu thành 10/10 câu có hát. Kiểm tra: `node tools/lyric_timing_test.mjs`.
- **Tìm lỗi phụ đề:** `node tools/sync_log.mjs <mã đơn> [bản] [--live]` in **tách bằng gì** (trường `stemBy`: RunningHub hay Modal Demucs) và nhật ký từng bước: bên nào làm (RunningHub, Modal, Cloudflare; bản đo trước 2027-01 có cả OpenAI), được hay lỗi, lý do, số giây, mã task. Nhật ký nằm trong KV `sync/<order>/<take>` (trường `log`, giữ qua các đợt đo lại, 60 dòng cuối, 60 ngày). Cùng nội dung in ra log Worker (`"log":"lyric-sync"`); log Modal bắt đầu bằng `stem <đơn>/<bản>`.
- So trên 2 bài đã có mốc chuẩn (2026-12-25, Cloudflare Whisper): mốc đầu câu từ giọng Modal lệch trung vị 0,00 giây, 90% câu dưới 0,24 và 0,84 giây.
- Trạng thái lưu KV `sync/<order>/<take>` (metadata `status` để cron liệt kê). Cron `sweepSync` đẩy tối đa 5 bản mỗi phút. Bước nặng ghi `processTries` trước khi chạy, quá 2 lần thì bỏ (để không kẹt nếu worker chết vì hết CPU).
- **Cần gói Workers Paid**: bước 2–3 tốn ~0,7s CPU (đo bằng node: giải nén ~0,1s, hạ mẫu ~0,6s).
- Chi phí mỗi bản: ~$0.06 tách giọng + khoảng $0.005–0.015 Modal (ước tính, GPU T4 $0.00015/giây, cao hơn khi máy phải khởi động) + Cloudflare gần như miễn phí. Chỉ đo khi mở khoá, đổi bản gửi đi, xem trang nghe / video lyric, hoặc dựng MV.

**Bỏ OpenAI `whisper-1`** (2027-01-01): OpenAI tắt model này ngày 2027-02-26, và tài liệu ghi `timestamp_granularities[]` chỉ chạy với `whisper-1` nên `gpt-transcribe` không thay được. `large-v2` là bản mã nguồn mở mà OpenAI từng giới thiệu cho API này.
- So trên 10 bài của v1 (5 bài khó), cùng giọng tách Demucs, `tools/lyric_whisper_bench.py`: `whisper-1` đo được 214 câu, `large-v2` 213 câu. Mốc đầu câu lệch trung vị 0,00 giây, 13/208 câu lệch quá 0,5 giây, 6,5% số chữ lệch quá 0,3 giây. Mức lệch này ngang với chính `whisper-1` giữa kết quả đã lưu và lần đo lại (13/210 câu, 9,4% số chữ). Chưa có người nghe lại để so với bài thật.
- Chỉ dùng Cloudflare thì không đủ: trong 108 bài cả hai bên cùng nghe (v1 và bản chính), OpenAI khớp từ 80% số câu ở 101 bài, Cloudflare 62 bài.
- **Thứ tự deploy:** `modal deploy tools/modal/slides_app.py` trước, worker sau. Worker mới gặp app Modal cũ thì `/listen` trả 404 và chỉ còn Cloudflare. App Modal dùng chung cho solsong.ai và v1, phần thêm vào không đổi các đường dẫn cũ.
- Model căn lời tiếng Việt có sẵn (`nguyenvulebinh/lyric-alignment`, MMS) cấm dùng thương mại.

**Kết quả thử trên 5 bài thật** (2026-12-05, `tools/lyric_sync_bench.py`, mỗi bài ~2 phút, 18 câu):

| Bài | OpenAI bản phối | OpenAI giọng tách | CF turbo giọng tách | CF whisper giọng tách |
|---|---|---|---|---|
| Tối Qua Đau Nay Vẫn Thương (rap) | 0 | 18 | 10 | 15 |
| Mẹ Giữ Ngày Mưa Cho Con (bolero) | 0 | 0 (lặp câu) | 0 | 15 |
| Lớp 12I nhớ lần dọn sân (lofi) | 18 | 18 | 0 | 18 |
| Tớ vẫn thích chơi cùng cậu (ballad nữ) | 0 | 18 | 0 | 16 |
| Tay Bố Thối Mà Thương Chẳng Vơi (EDM) | 0 | 18 | 0 | 13 |

- Câu cả OpenAI và CF whisper cùng căn được: mốc đầu câu lệch trung vị 0,2–0,4s, gần như tất cả ≤ 1s. CF whisper không có lời gợi ý nên đây là 2 nguồn độc lập. Chưa có người nghe lại để so với bài thật.
- `whisper-large-v3-turbo` của Cloudflare bịa chữ ("Hãy subscribe cho kênh…"), không dùng.
- **Chỉnh mốc theo năng lượng giọng tách** (`voice.ts`, 2026-12-15): Whisper trả mốc chữ liền nhau nên chữ đầu câu nuốt cả khoảng lặng trước nó, mốc đầu câu OpenAI sớm 0,3–1s. `alignLyrics(..., voice)` kéo đầu câu về chỗ giọng bật lên trong chữ đầu, mỗi chữ bắt vào chỗ giọng bật lên gần mốc Whisper (quy hoạch động; chữ rơi vào chỗ im thì buộc dời tới chỗ giọng bật lên sau đó), chữ cuối kéo tới lúc giọng tắt. Tốn ~16 ms CPU. Đo trên 4 bài bench, so với mốc ghi tay trên phổ giọng tách: đầu câu lệch trung vị 0,57s → 0,03s (16 câu); từng chữ 0,20s → 0,04s, chữ lệch >0,3s từ 48% → 10% (40 chữ). Kết quả đo trước ngày này (KV `sync/…`) giữ nguyên, muốn đo lại phải xoá key `sync/` và `timing/` của bản đó (~$0.07/bản).
- Workflow gốc (`SOLYC/pipeline-studio`, `song_timing.py`) dùng wav2vec2 tiếng Việt + Whisper-small fine-tune lời hát chạy trên máy (~850 MB model). Chưa port: cần Cloudflare Containers (gói Paid) và Docker.

## Kết quả test thật MV theo CAM (2026-12-01, local)

- Bài `a140d000a721` "Bát Cháo Ấm Đêm Nào" (mẹ Lan, Ballad, GPT-6.1 Sol): critic 100, hook lặp ở điệp khúc, lời nhắn ở outro. 2 bản dài 97s và 96s (vẫn hơi quá 1:30).
- MV `d32d7e1c2ebf` (Amateur 480p, 9:16, mốc lời ước lượng vì thiếu key OpenAI): 11 SQ (8–15s), 4 nhân vật (có bản trẻ của Mai), 2 bối cảnh, 2 đạo cụ. Cả 11 clip Seedance 2.5 quay xong, không lỗi, khoảng 7 phút sau khi duyệt. MV **$13.50** ($0.71 ảnh + $12.79 clip; ước tính trước khi duyệt $12.87). Cả đơn gồm Suno $0.08, viết lời $0.020, kịch bản $0.078: **$13.67**.
- Báo cáo chi tiết: https://songreel-poc.quan-dv.workers.dev/reports/mv-cam-test-2026-12-01/ (file tĩnh trong `public/reports/`, có video và ảnh thật; bản gốc trên Claude: https://claude.ai/artifact/R4J5nJTqRY2Guq34xZJouA) Nhân vật và bối cảnh nhất quán giữa các SQ.
- Kịch bản GPT-6.1 Sol mất khoảng 2 phút 40 giây.
- Lưu ý khi chạy local: chép file vào `dist/` làm `wrangler dev` reload và cắt request đang chạy; khoá `busy_until` giữ bước đó tới hết hạn.

## Kết quả test thật (2026-11-23)

- **Amateur** trên live (MV `2602ffa124fb`, bài 2:20, 9:16): xong sau 10,6 phút, tốn $5.62.
  - Storyboard: 5,3 phút, $1.62.
  - 20 clip Veo 3.1 fast: 5,4 phút, $4.00 ($0.20/clip). 20/20 clip đạt, mỗi clip 8 giây 720×1280; khung đầu và khung cuối của clip khớp ảnh đã duyệt.
  - Mốc lời: ước lượng (xem mục trên).
- **Pro** (Seedance 2.0 mini): storyboard chạy thật ở local, 5 phút, $1.86. **Bước quay clip chưa chạy thật trong pipeline.**
- **Cinematic**: giống Pro, chưa chạy thật.
- 2 lần anh Hà thử Pro lúc 01:09 và 01:36 đều lỗi `RunningHub LLM 524`. Đã sửa bằng cách gọi LLM dạng stream (version `d6ce6339`).

## Chưa làm / chưa kiểm chứng

- Thanh toán thật (Viết Quân làm riêng), gửi email/Zalo. Gói tạo phim chưa trừ vào giá MV thật, chỉ đổi nhãn "Đã có trong gói".
- MV:
  - Mốc lời có khi phải dùng ước lượng (xem "Việc tiếp theo"), lúc đó chữ có thể lệch nhạc vài giây.
  - Chưa ghép phía server (4K, xuất nhanh), vì Worker không chạy được ffmpeg, cần Container.
  - Chưa thử xuất trên điện thoại.
  - Mở MV không cần mã. Chỉ tạo MV mới cần mã.
- Audio QC (loudness/clipping): hiện chỉ kiểm tra có file.
- Giá mỗi lần gọi LLM qua RunningHub: response API chỉ trả token; số tiền xem ở trang Nhật ký cuộc gọi của RunningHub. Đo 2026-12-01 với GPT-6.1 Sol: viết lời 2.427 token $0.020, kịch bản MV 9.166 token $0.078 (khoảng $8.5 / 1 triệu token).
- Độ ổn định khi nhiều đơn cùng lúc, tỉ lệ Suno lỗi.
- Đánh giá lời bằng người Việt đọc/nghe mù.

## TEST Worker thanh toán VNPAY — trạng thái 2026-12-06

- Worker TEST độc lập đã deploy: `songreel-v2-test` tại `https://songreel-v2-test.quan-dv.workers.dev`, chỉ dùng D1 `songreel-v2-test-db` và KV `songreel-v2-test-blobs`.
- D1 TEST đã ghi nhận migration `0001`–`0009`; bảng payment ledger hiện diện. Secrets TEST `POC_PASSCODE` và `VNPAY_HASH_SECRET` đã đặt qua Wrangler, không đọc lại giá trị.
- **Thanh toán đang tắt** (`PAYMENT_ENABLED=false`); endpoint readiness trả `DISABLED`.
- Không đổi Production, Roomcraft AI hoặc DNS hiện hữu. `songs-test.solyc.net` hiện trả HTML SOLYC Casa và không có TXT `_cf-custom-hostname` xác minh. Không gắn domain hoặc trỏ callback vào đây.
- Đã qua typecheck/build/diff check, browser mock checkout, và smoke tests tổng hợp cho ownership, media entitlement, tạo URL Sandbox chưa thanh toán, trạng thái thanh toán và từ chối IPN chữ ký giả. Fixture local đã dọn; D1 TEST từ xa hiện không có order/payment/entitlement.
- **Đã thử Sandbox:** VNPAY chấp nhận thẻ NCB test và OTP, Return có chữ ký hợp lệ với `ResponseCode=00`, `TransactionStatus=00`, transaction `15760725`, số tiền 149.000đ. Return ban đầu bị handler từ chối do VNPAY bỏ `Version`, `Command`, `CurrCode`; đã sửa theo hướng các trường này tùy chọn ở browser Return nhưng vẫn kiểm tra nếu provider gửi, deploy version `6a212f3b` và replay trả HTTP 303.
- **IPN chưa nhận được:** Không có request/IPN event trong Worker/D1. Các payment attempt vẫn PENDING, không có transaction number trong ledger, không có entitlement. Browser Return chỉ để hiển thị và không settlement.
- Đã xóa synthetic order và các payment rows TEST; D1 TEST hiện không có order/payment/event/entitlement fixture. Thanh toán đã tắt lại (`PAYMENT_ENABLED=false`), readiness xác nhận `DISABLED`.
- Việc cần VNPAY: đăng ký và xác nhận IPN URL `https://songreel-v2-test.quan-dv.workers.dev/api/payments/vnpay/ipn` cho terminal TEST, rồi chạy lại giao dịch test để xác minh IPN → PAID → entitlement → tải sản phẩm. Return URL hoạt động tại `https://songreel-v2-test.quan-dv.workers.dev/api/payments/vnpay/return`.
- `songs-test.solyc.net` vẫn là SOLYC Casa, không thay DNS/gắn domain. Không sửa Production hoặc Roomcraft AI, không có thanh toán tiền thật.
- Chi tiết: `FINAL_ACCEPTANCE_REPORT.md`; việc còn lại: `TASKS.md`.
