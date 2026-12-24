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

## Bỏ mã truy cập, đóng Xưởng MV (2026-12-22)

- Không còn mã truy cập (`POC_PASSCODE`, header `X-Passcode`) ở web lẫn API. Việc tốn tiền hoặc đổi đơn cần đăng nhập (`denied` trong `index.ts`). Các đoạn bên dưới còn nhắc "cần mã truy cập" là lịch sử.
- Xưởng MV đóng: `POST /api/mv` và `POST /api/mv/:id/approve` trả 410. Link cũ `?mv=<id>` vẫn xem và xuất được; `?studio=1` mở màn kết quả bình thường. Muốn mở lại thì phải có bước kiểm thanh toán gói MV ở máy chủ trước.
- Gỡ trang `?uat=1` và `POST /api/test/fixture-order`.
- Gỡ `POST /api/admin/payments/querydr` và `/refund`: tra soát, hoàn tiền làm trên trang quản trị của VNPAY cho tới khi trang admin (đang ở `v1`) được đưa sang. Hoàn tiền bên VNPAY không tự cập nhật trạng thái trong D1.
- Gỡ `tools/e2e_orders.py`, `e2e_mv.py`, `e2e_v18.py` (chạy bằng mã truy cập).
- Sau khi deploy: xoá secret bằng `npx wrangler secret delete POC_PASSCODE`.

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
- **Secrets:** `RUNNINGHUB_API_KEY` (key của RoomCraft, tiền trừ ví RoomCraft), `OPENAI_API_KEY` (Whisper đo mốc lời, xem "Mốc lời đo thật"; prod chưa có) và `SMTP_GMAIL_USER` / `SMTP_GMAIL_APP_PASSWORD` (gửi email bài xong). Bản local nằm trong `.dev.vars` (đã gitignore).
- **Workers AI** (binding `AI`): Whisper `@cf/openai/whisper` đo mốc lời, tính vào account SOLYC (10.000 neuron/ngày miễn phí, ~41 neuron/phút audio).
- **Gói Cloudflare:** account SOLYC đang ở gói **Free** (CPU 10 ms/request, không có Containers). Bước đo mốc lời cần ~0,7s CPU nên chỉ chạy được khi lên Workers Paid; trên gói Free nó thử 2 lần rồi quay về mốc ước lượng.
- **RunningHub** (`src/worker/runninghub.ts`) theo developer kit chính thức: https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/tree/main/developer-kit (`llms.txt`, `rh-api-contract.md`).
  - Endpoint và tham số chỉ lấy từ `model-registry.public.json` của kit, không tự đặt. Base URL giữ `https://www.runninghub.ai/openapi/v2` (key chạy trên `.ai`).
  - File cục bộ (ảnh khách) upload qua `/media/upload/binary` rồi mới dùng URL. `FAILED` và `CANCEL` đều là lỗi. Chỉ thử lại lỗi mạng, 429, 5xx. Response cuối lưu KV `rhraw/<taskId>` 30 ngày.
  - Registry còn liệt kê `seedance-v1.5-pro` nhưng gọi thật báo "đã ngừng dịch vụ" (2026-11-23).
  - **Suno có lúc trả Opus trong `.mp4`** dù đã gửi `audioFormat: mp3` (từ tối 2026-12-24). `src/worker/song.ts` nhìn nội dung file, không phải mp3 thì gửi Modal đổi (`POST /mp3` của `solsongs-slides`, 5 đến 30 giây, dùng `SLIDES_URL` + `SVC_TOKEN`). Modal hỏng thì đơn chờ, thử lại mỗi 30 giây, tối đa 15 phút. Mang sang bản nào thì bản đó phải có `SLIDES_URL`, và deploy app Modal trước worker.

## Pipeline (`src/worker/pipeline.ts`)

1. **Brief:** chuẩn hoá bảng hỏi, chặn nội dung vi phạm bằng regex `BLOCK`, tự chọn giọng khi khách để "Chọn giúp tôi".
2. **Lyricist:** gọi LLM qua `www.runninghub.ai/llm/v1` (từ 2026-12-11, `llm.runninghub.ai` chặn request từ Cloudflare; đường www mặc định bật suy nghĩ nên gửi kèm `reasoning_effort: "none"`) với model khách chọn (`WRITERS` trong `src/shared/catalog.ts`):
   - Dự phòng (`src/worker/llm.ts`): RunningHub LLM lỗi tạm thời (5xx, 429, đứt giữa chừng, mất kết nối) thì gọi thẳng OpenAI `gpt-6.2-sol` bằng `OPENAI_API_KEY` (`reasoning_effort: low`, model này không nhận `none`). Cả hai cùng lỗi tạm thời thì đơn không bị tính lượt viết, chờ 30 giây rồi thử lại, tối đa 10 phút từ lúc tạo đơn. Lượt tạo lại cũng đi qua dự phòng này.
   - `sol` = `openai/gpt-6.2-sol` (mặc định, đổi từ 6.1 ngày 2026-12-06 theo bench bên dưới)
   - `claude` = `anthropic/claude-sonnet-5.5`
   - `gemini` = `google/gemini-4-hydrogen`
   - Prompt nằm ở `src/worker/prompts.ts`, chỉ phía server.
   - Nếu model trả JSON hỏng, server tự cắt bớt rồi parse lại.
3. **Critic** (`src/worker/critic.ts`, theo skill `ref/sol-songwriting`, 2026-12-06): đủ 10 phần, 24–34 câu, câu tối đa 9 tiếng, tên người nhận trong điệp khúc, và **Verse 1/2 + Pre-Chorus 1/2 khớp số câu, số tiếng, bằng/trắc từng vị trí** (port phần so cặp của `scripts/check_lyrics.py`, cho kết quả giống script trên bài mẫu). Lỗi trả về chỉ rõ câu và vị trí tiếng để AI sửa. Thanh cuối câu khác nhau và ít vần chỉ ghi chú. Vi phạm thì sửa, tối đa 3 lần gọi tổng cộng; hết lượt vẫn gửi Suno.
4. **Music Director:** ghép style tags (thể loại, cảm xúc, thời đại, giọng, nhạc cụ, BPM) và gắn tag cho lời (`[Verse 1]`, `[Pre-Chorus 1]`, `[Chorus]`, `[Bridge]`, `[Final Chorus]`, `[Outro]`, cuối là `[End]`).
   - **Bài ~3 phút, đủ 10 phần theo skill sol-songwriting** (2026-12-06, thay bố cục 2 phút của v1.8): Intro (1 câu hát), Verse 1 (4), Pre-Chorus 1 (2), Chorus (4), Verse 2 (4, cùng khung Verse 1), Pre-Chorus 2 (2), Chorus, Bridge (2), Final Chorus, Outro (1–2), khoảng 29 câu, mỗi câu 5–8 tiếng (tối đa 9). Gửi Suno `duration: 180` (`FULL_SONG_SECONDS`), cả bản acoustic. Lời ≤ 22 câu (đơn cũ tạo lại) vẫn 120 giây; lời khách dán ≤ 28 câu ép 120, dài hơn thì để Suno tự quyết.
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
2. **`script`:** GPT-6.1 Sol (`MV_STORY_SYSTEM` trong `prompts.ts`, theo skill cam-mv-scriptwriter / cam-sq-breakdown / cam-asset-minimizer / cam-shot-designer):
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
- **Mốc lời** `GET /api/orders/:id/timing?take=&dur=` (`timing.ts`): có kết quả đo thật (`lyricSync.ts`) thì trả mốc đo, chưa có thì trả mốc ước lượng và bắt đầu đo ngầm. Mốc từng chữ lấy từ bước đo (`TimedLine.words`, đo từ 2026-12-15); kết quả đo cũ và mốc ước lượng thì chia theo độ dài chữ. Lưu KV `timing/...` 60 ngày. Mở khoá hoặc đổi bản gửi đi cũng bắt đầu đo bản đó.
- **Album** (`Album.tsx`, `album.ts`, `lyricVideo.ts`): tên album, dành tặng, dòng phụ, ảnh bìa (bắt buộc), kiểu Polaroid sáng/đêm, các bài đã tạo trên trình duyệt này (localStorage `solsongs_orders`).
  - Phòng nghe: video lyric 9:16 vẽ trên canvas, chép `alPaint()` của bản ref (polaroid, lời theo từng chữ, sóng âm theo nhạc, logo). Bài chưa mở khoá chỉ phát đoạn nghe thử 40s.
  - Xuất video lyric: MediaRecorder trên trình duyệt, 720×1280, theo thời gian thật của bài; cần gói tải về của bài đó. Đo thật: bài 2 phút ra MP4 51 MB. **Phải giữ tab hiện trên màn hình**, tab chạy nền thì trình duyệt ngừng vẽ khung hình.
  - Có ảnh bìa thì tự lưu album lên server (`POST /api/albums` cần mã truy cập, trả `code` + `token`; sửa bằng `PUT /api/albums/:code` với header `X-Album-Token`). Token nhớ trong localStorage `solsongs_album`.
  - Link album `/a/<code>` (`AlbumPublic`, `GET /api/a/:code`): ảnh bìa, phòng nghe phát lần lượt các bài đã mở khoá.

## Frontend (`src/web/`)

- React 19. Trang chủ, bảng hỏi, màn chờ, màn kết quả và Xưởng MV tự vẽ bằng HTML/CSS lấy từ `ref/solsongs-v1.6.1.html`, không dùng thư viện component nào (đã gỡ Astryx):
  - `StudioShell.tsx`: thanh trên cùng (logo sóng âm, tab Trang chủ / Bài hát / Xưởng MV, nút "Kết nối AI") và lớp bọc `.studio`. Tab Xưởng MV chỉ bấm được khi bài đã xong; nút "Kết nối AI" chỉ hiện thông báo đang phát triển.
  - `app.css`: chỉ phần nền chung (box-sizing, font, nền tối), giống đầu CSS của bản ref.
  - `studio.css`: CSS của bản ref lồng trong `.studio`. Phần riêng của app nằm ở cuối file.
  - `Wizard` (8 chương, cột tiến trình bên trái), `Waiting`, `Result`.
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
- **Đóng khi thiếu cấu hình:** ngoài `local`, thiếu `ADMIN_SECRET` (≥32 ký tự), SMTP hoặc hai biến Access thì mọi API admin trả 503.
- **Đăng nhập:** tài khoản nhân viên (bảng `staff`) tách khỏi khách. Cloudflare Access xác minh email, rồi vào thẳng mã TOTP bắt buộc (`POST /login/start` cấp vé theo email trong JWT; lần đầu quét QR). Sai tối đa 10 lần mỗi ngày, tải lại trang không tính lại. Mã email 6 số chỉ còn cho máy dev (`APP_ENV=local`, không có Access), hiện trên màn hình khi localhost + `DEV_LOGIN_CODES=1`. Phiên 8 giờ, tối đa 2 phiên mỗi người, cookie `__Host-ss_admin`. Khoá TOTP mã hoá bằng `ADMIN_SECRET`: đổi secret này thì mọi người phải đặt lại mã ứng dụng.
- **Quyền:** mỗi API tự gọi `need()`; vai trò và trạng thái đọc lại từ D1 mỗi request nên khoá hoặc thu hồi có hiệu lực ngay. Quyền `U` cần ủy quyền còn hạn. Mọi lượt ghi, lượt mở chi tiết và lượt bị từ chối vào `staff_audit` (trigger chặn sửa, xoá).
- **Vai trò AD (Quản trị cao nhất, 2026-12-23):** `scopeOf` cho AD mọi quyền, kể cả quyền `U` mà không cần ủy quyền hay trần tiền. Luật hai người so theo id nhân viên nên AD vẫn không tự duyệt việc mình lập, không tự gửi lệnh hoàn mình đã duyệt, không tự đổi hay khoá tài khoản mình. Nội dung khiếu nại vẫn phải nhận vụ mới mở được. Không cần migration. Tạo lúc đầu bằng `tools/admin_bootstrap.mjs --ad`, về sau mời như vai trò khác.
- **Không trả ra API:** câu chuyện, lời, tên bài, prompt, owner token. Email khách che bớt. Nội dung khiếu nại và ảnh chỉ mở cho người phụ trách.
- **Hai người:** người lập đề nghị hoàn không tự duyệt, người duyệt không tự gửi lệnh; sửa đề nghị thì phải duyệt lại. Nhân sự: QT lập, DH có ủy quyền A03 duyệt. Gỡ bài: RT lập, RT khác có C09 duyệt (nút trong email báo cáo vẫn chạy như cũ).
- **Hoàn VNPAY:** lệnh gửi đúng một lần. Cổng không trả lời rõ thì thành "chưa rõ", không gửi lại; TC xác nhận kèm bằng chứng mới thành "đã hoàn". Hai API cũ `/api/admin/payments/querydr` và `/refund` (khoá bằng `POC_PASSCODE`) đã bỏ.
- **Đang chạy trên solsong.ai:** migration `0018`–`0021` đã chạy trên D1 `songreel`. Ứng dụng Access "Solsong Admin (solsong.ai)" (tài khoản Cloudflare SOLYC) chặn `solsong.ai/admin*` và `solsong.ai/api/admin*`, chỉ cho từng email trong policy "Solsong admin - ba nhan vien"; đăng nhập bằng mã một lần qua email (One-time PIN) hoặc tài khoản Cloudflare. `ADMIN_SECRET`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` đặt bằng secret của worker. AD, DH, QT đầu tiên tạo bằng `tools/admin_bootstrap.mjs`.
- **Thêm nhân viên:** mời trong `/admin` rồi thêm email đó vào policy Access ở trên; thiếu một trong hai thì không vào được. Thôi việc thì khoá trong `/admin` và xoá khỏi policy.
- **Địa chỉ `*.workers.dev`:** không qua cổng Access nên trang `/admin` (chỉ là khung đăng nhập) vẫn mở được, còn API trả 403 vì worker tự kiểm JWT.
- **Kiểm tra:** `node tools/admin_test.mjs` (Miniflare, dữ liệu giả, VNPAY giả, chặn mọi request ra ngoài). Thêm `--serve` để giữ server ở :8787 và xem giao diện.
- **Chưa làm:** bù lượt, sự cố, sự kiện chuyển đổi, chi phí OpenAI/Modal/Cloudflare, kết kỳ, báo cáo AI, xuất tệp, chọn kỳ tuỳ ý. Khối chưa có nguồn ghi "Chưa có nguồn". Lịch giờ làm việc chưa chốt nên hạn khiếu nại tính giờ đồng hồ.
- **0021 và các view:** admin đọc `payment_items_all`, `entitlements_all` do `0021_sing_video.sql` tạo. Phần thanh toán của khách trên `main` vẫn dùng bảng gốc.
- **Không đưa từ v1 sang:** nút báo cáo cho người nghe (hàng chờ "Báo cáo bài hát" vì thế trống), thanh toán giả lập, trang `admin-huong-dan.html`. Bài bị gỡ thì link chia sẻ báo không tìm thấy; chủ bài nhận email.
- **Chưa kiểm chứng:** gửi email thật (lời mời, trả lời khách), đăng nhập thật qua Access rồi TOTP, hoàn tiền với VNPAY sandbox thật.
## Xưng hô theo quan hệ (mockup `mockups/xung-ho.html`, 2026-12-22)

- Chương 1 của bảng hỏi: chọn quan hệ xong hiện khung hỏi phần chưa rõ (người ấy là anh/chị/em, người hát là bố/mẹ/cô/chú…), rồi chọn cặp xưng hô hoặc tự ghi. Bảng lựa chọn, kiểm tra dữ liệu dùng chung web và worker: `src/shared/address.ts`. Chọn quan hệ không còn tự nhảy sang chương 2.
- `Answers` thêm `relPath`, `you`, `me`. Đơn cũ hoặc trang web cũ không có thì vẫn dùng bảng `PRON`. Không cần migration.
- Worker (`src/worker/address.ts`): `relationText` ghi rõ quan hệ cho AI; `checkAddress` soát lời, sai cặp xưng hô thì vào lỗi của critic để AI viết lại (chỉ đơn có `you`). Giọng "Chọn giúp tôi" theo cách người hát xưng.
- Kiểm tra: `npx tsx tools/address_test.ts` (không tốn tiền), thêm `--ai` để viết lời thật 4 quan hệ (chỉ LLM). 2026-12-22: cả 4 bài không lỗi xưng hô ngay lượt đầu, dù lời kể dùng "mình".

## Music Director (2026-12-21)

- `src/worker/director.ts`, prompt trong `prompts.ts` (`ANALYST_SYSTEM`, `DIRECTOR_SYSTEM`), theo skill `cam-suno-custom-director`. Model `anthropic/claude-sonnet-5.5` qua `lyricsText` (RunningHub lỗi tạm thời thì sang OpenAI).
- Bước 1, trước lượt viết lời đầu: phân tích câu chuyện (người hát, người nhận, cảm xúc, chi tiết riêng, thông điệp) → `brief.analysis`, đưa vào lời nhắn cho nhạc sĩ AI. Chạy một lần (`brief.analysisTried`).
- Bước 2, khi lời đạt (cả lời khách dán trong studio): AI chọn dòng nhạc con, nhạc cụ, nhịp, giọng, phối khí từng đoạn, exclude. Code ghép: thể loại khách chọn luôn đứng đầu, giữ mô tả giọng và exclude theo luật cũ, BPM trong ±8% (studio giữ đúng BPM và key), lọc tên nghệ sĩ và ký tự lạ. Phối khí gắn vào nhãn đoạn: `[Verse 1: spare felt piano]`. Kết quả lưu `brief.direction`; lượt tạo lại dùng lại. Bản acoustic giữ style acoustic cũ.
- AI lỗi ở bước nào thì bỏ bước đó, dùng bảng style cũ (`direct()`). Tắt hẳn: var `MUSIC_DIRECTOR=off`.
- Thử 2026-12-21 trên bản v1: mỗi bước AI khoảng 6–7 giây.

## Gửi lại bài lỗi (2026-12-19)

- "Sửa thông tin" trên màn bài lỗi rồi gửi lại vẫn tạo đơn mới, nhưng web gửi kèm header `X-Replaces: <id đơn lỗi>`. Máy chủ ghi `replaced_by` cho đơn lỗi (chỉ đơn `failed` của chính tài khoản đó).
- Đơn có `replaced_by` không hiện trong tài khoản (`/api/me/songs`) và không tính vào giới hạn bài mỗi ngày. Dữ liệu vẫn giữ trong D1 để tra lỗi.
- Migration `0016_order_replaced.sql` ẩn luôn các đơn lỗi cũ đã có bài gửi lại sau đó (cùng tài khoản, cùng người nhận, dịp, kiểu lời).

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
CLOUDFLARE_ACCOUNT_ID=ea28840f37798a375f2c269f7b3ba709 npm run deploy
```

## Công cụ (`tools/`)

- `suno_test.py`: gọi thử Suno trực tiếp, tải mp3 về `out/suno/`.
- `bench_lyrics.py`: benchmark viết lời nhiều model, xuất JSON + HTML vào `out/bench/`.
- `align_check.ts`: kiểm tra căn lời và chia shot trên 1 kết quả Whisper.
- `sq_check.ts`: kiểm tra gom beat thành SQ (không gọi API).
- `assemble_timeline.py <base> <mv-id> [out.mp4]`: ghép MV từ `timeline.json` bằng ffmpeg (cắt thẳng, có nhạc, chưa có phụ đề). Không tốn tiền.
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
3. Cùng lúc cho OpenAI `whisper-1` (có lời bài làm gợi ý) và Cloudflare `@cf/openai/whisper` (không gợi ý) nghe giọng tách, căn lời từng bên bằng `align.ts`, lấy bên căn được nhiều câu hơn (bằng nhau thì OpenAI).
4. Hỏng hết thì trả null, nơi gọi dùng mốc ước lượng.
- Trạng thái lưu KV `sync/<order>/<take>` (metadata `status` để cron liệt kê). Cron `sweepSync` đẩy tối đa 5 bản mỗi phút. Bước nặng ghi `processTries` trước khi chạy, quá 2 lần thì bỏ (để không kẹt nếu worker chết vì hết CPU).
- **Cần gói Workers Paid**: bước 2–3 tốn ~0,7s CPU (đo bằng node: giải nén ~0,1s, hạ mẫu ~0,6s).
- Chi phí mỗi bản: ~$0.06 tách giọng + ~$0.012 OpenAI + Cloudflare gần như miễn phí. Chỉ đo khi mở khoá, đổi bản gửi đi, xem trang nghe / video lyric, hoặc dựng MV.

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
