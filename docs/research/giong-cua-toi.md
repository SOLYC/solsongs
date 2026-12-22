# Nghiên cứu khả thi: "Giọng của tôi"

Ngày 2026-12-10. Mục tiêu: khách thu vài đoạn giọng, bài hát lời tiếng Việt được hát bằng chính giọng đó.
Lần nghiên cứu này không gọi API tốn tiền ($0). Mức kiểm chứng của từng ý ghi ở cuối mỗi mục: **[đã kiểm]** là xem trực tiếp file, số liệu hoặc registry; **[tài liệu]** là chỉ đọc trên web, chưa thử.

## Tóm tắt

- Trên RunningHub hiện **không có đường nào làm trọn** tính năng này với tiếng Việt tốt:
  - Suno v6 nhận `personaId`, nhưng registry không có endpoint nào để **tạo** persona hay voice.
  - Mureka clone được giọng nhưng hát tiếng Việt kém, và mỗi lần clone tốn ~$4.2.
- **Đề xuất: giữ Suno hát như bây giờ, rồi đổi âm sắc sang giọng khách (singing voice conversion, SVC).** Các bước: tách vocal (đã có `stem-song`) → đổi giọng bằng Seed-VC (zero-shot, chỉ cần 10–30 giây mẫu) → trộn lại với beat.
  - SVC giữ nguyên lời và cao độ của bản Suno, chỉ thay âm sắc. Vì vậy thanh điệu tiếng Việt về lý thuyết giữ được bằng chất lượng Suno hiện tại.
  - Cần một GPU endpoint ngoài registry RunningHub, nên phải được sếp đồng ý nới quy tắc "chỉ dùng registry".
- Hướng đáng chờ: **Suno Voices** (ra mắt cùng v5.5, tháng 3/2026). Suno tự hát bằng giọng khách, có bước xác minh người nói. Hiện chỉ có qua wrapper không chính thức (vd Unifically), RunningHub chưa có endpoint tạo voice. Nên hỏi RunningHub có định thêm không.
- Bước tiếp theo nên làm trước khi code: **PoC Seed-VC chạy local trên RTX 3060 của máy này ($0)** với 2–3 bài Suno thật. Đo độ giống giọng (nghe) và độ rõ lời (Whisper so lời, dùng lại `tools/lyric_sync_bench.py` / `align.ts`).

## RunningHub có gì (registry đọc ngày 2026-12-10, commit gần nhất 2026-11-10)

| Endpoint | Làm gì | Có dùng được cho "Giọng của tôi"? |
|---|---|---|
| `rhart-audio/suno-v6/custom`, `upload-cover`, `extend` | Có tham số `personaId` (loại trừ với `customModelId`) | Không có endpoint **tạo** persona/voice, nên không lấy được `personaId` cho giọng khách. Persona tạo trên suno.com thuộc account khác, gần như chắc không dùng chéo được. |
| `rhart-audio/suno-v6/upload-cover` | Suno hát lại một file audio | Thay giọng bằng giọng Suno, ngược với mục tiêu. |
| `mureka-ai/vocal-clone` → `mureka-v9/generate-song` (`vocalId`) | Clone giọng rồi Mureka sáng tác + hát | Có, nhưng tiếng Việt kém (xem dưới). Clone 30 CNY (~$4.2) mỗi giọng. |
| `mureka-ai/files-upload` purpose `vocal` | Lấy `vocalId` rẻ (0.07 CNY) | Registry có liệt kê, nhưng gọi thật báo lỗi "tham số purpose không tồn tại". |
| `minimax/music-cover` (+ `-preprocess`) | Cover bài từ audio tham chiếu, đổi phong cách | Không clone giọng khách. |
| `bytedance/doubao-voice-clone`, `rhart-audio/text-to-audio/voice-clone`, `doubao-seed-audio-1.0` | Clone giọng **nói** (TTS) | Giọng nói, không hát. |
| `mureka-ai/stem-song` (`audio-separation-1`) | Tách vocal / beat, 0.41 CNY (~$0.06) | Dùng được làm bước 1 của hướng SVC, app đã có sẵn. |

Không có model SVC hay RVC nào trong registry. RunningHub còn có kiểu "AI app / workflow ComfyUI", nhưng đó không phải endpoint trong registry, và tao chưa tìm thấy app Seed-VC công khai trên RunningHub. **[đã kiểm]** registry, `pricing.public.json`, `capabilities.md` của developer kit; **[tài liệu]** phần AI app.

## Thử nghiệm cũ (Mureka, `tools/mureka_clone_test.py`, kết quả trong `out/mureka/state.json`)

- `vocal-clone`: thành công, 11 giây, **$4.28**.
- `mureka-v9/generate-song` có `vocalId`: 151 giây, $0.05, ra 1 bài 137 giây. Không có `vocalId`: 65 giây, $0.05.
- `files-upload` purpose `vocal`: lỗi tham số, như ghi ở bảng trên.
- Đánh giá "hát tiếng Việt không tốt" lấy từ HANDOFF (do nhóm đã nghe). Lần này tao không nghe lại.

**[đã kiểm]** số liệu trong state.json.

## So sánh các hướng

| Hướng | Tiếng Việt (thanh điệu) | Mẫu giọng cần | Thời gian thêm | Giá / bài (2 bản) | Đồng ý & chống giả giọng | Rào cản chính |
|---|---|---|---|---|---|---|
| **A. Suno + SVC hậu kỳ (Seed-VC)** — đề xuất | Lời và cao độ lấy từ Suno, nên thanh điệu ≈ bản Suno hiện tại. Rủi ro: méo ở hơi thở, bè, reverb của Suno; độ giống giọng ở mức khá (zero-shot) | 10–30 s, không cần train | +1–3 phút (tách giọng ~30 s + đổi giọng + trộn); cold start nếu GPU serverless | Suno $0.08 + tách giọng 2×$0.06 + GPU ~2×$0.03–0.06 ≈ **$0.25–0.35** | Tự làm: thu trực tiếp + đọc câu ngẫu nhiên + so khớp người nói (xem UX) | Seed-VC không có trên RunningHub: phải tự host (Replicate Cog / Modal / RunPod, hoặc AI app RunningHub). Cần trộn audio ở ngoài Worker (gói Free của Worker chỉ có 10 ms CPU) |
| **B. Suno Voices** (persona từ giọng khách) | Suno tự hát nên bằng chất lượng hiện tại, giọng có thể giống hơn SVC. Chưa có đánh giá tiếng Việt | ~20–30 s hát + 1 câu đọc xác minh | Như hiện nay + tạo voice 1 lần | Unifically: ~$0.64 mỗi voice + giá Suno của họ | Có sẵn: Suno bắt đọc câu ngẫu nhiên để khớp giọng hát | RunningHub không có endpoint tạo voice. Wrapper không chính thức có thể vi phạm điều khoản Suno, rủi ro bị khoá. Phải chuyển cả bước tạo nhạc sang nhà cung cấp đó |
| C. Mureka clone + generate | Kém (đã thử) | 15–30 s | 1–2.5 phút | $4.2 clone + $0.05/bài | Không có sẵn | Chất lượng tiếng Việt, giá clone |
| D. ElevenLabs Voice Changer (+ Instant Voice Clone) thay Seed-VC trong hướng A | Thiết kế cho giọng nói; tài liệu không nói rõ có giữ cao độ khi hát | ~1 phút cho IVC | Nhanh (API ≤ 5 phút audio) | Tính theo credit/phút, chưa xác minh giá | IVC yêu cầu cam kết quyền dùng giọng; PVC có xác minh bằng giọng | Không chắc hát được; dữ liệu giọng lưu ở ElevenLabs |
| E. RVC (train model riêng) | Âm sắc tốt hơn Seed-VC theo benchmark tiếng Trung | ≥ vài phút sạch + train 10–30 phút GPU | Lần đầu lâu | Train ~$0.5–2 mỗi khách | Tự làm | Bắt khách thu nhiều, không hợp sản phẩm quà tặng |
| F. Kits.ai API | Chưa có đánh giá | Train qua web app | — | Gói tháng | — | Không thấy API train; điều khoản (nguồn thứ ba) nói Kits sở hữu model giọng |

Ghi chú về mức kiểm chứng:
- Giá RunningHub (Suno, tách giọng, Mureka) lấy từ `pricing.public.json` và số đo cũ **[đã kiểm]**.
- Giá GPU, giá Unifically, ElevenLabs, Kits, và mọi nhận định chất lượng **[tài liệu]**.

### Vì sao hướng A hợp tiếng Việt hơn Mureka

- Khi hát, thanh điệu chủ yếu nằm ở cách ca sĩ uốn nốt quanh giai điệu và cách phát âm phụ âm/nguyên âm.
- SVC (Seed-VC có điều kiện F0) lấy **nội dung + F0 từ bản nguồn** (Suno, vốn đã được app chấp nhận), chỉ thay âm sắc. Nó không tự phát âm lại, nên ít khả năng hỏng dấu hơn so với để model khác (Mureka) tự hát tiếng Việt.
- Rủi ro còn lại:
  - Seed-VC chưa được đánh giá công khai cho tiếng Việt khi hát. Nghiên cứu VLSP 2025 nói zero-shot VC tiếng Việt (giọng nói) vẫn là bài toán mở.
  - Giọng nam ↔ nữ cần dịch tông. Giảm rủi ro bằng cách cho Suno hát đúng giới tính của khách (`vocalGender`) và chọn tone theo quãng giọng đo được từ mẫu (v3.2 đã có phân tích quãng giọng, app đã có `autoKey`).

**[tài liệu]**, PoC sẽ kiểm.

## Đề xuất

**Hướng A.** Chạy PoC trước, chưa đụng app:

1. **PoC local ($0, ~1–2 ngày).**
   - Cài Seed-VC (bản singing 44.1 kHz, bật F0) trên RTX 3060 12 GB.
   - Dữ liệu: 3 bài Suno có sẵn (`out/lyric-bench/*/vocals.mp3` + `stems.zip`), 2–3 giọng mẫu do người trong nhóm tự thu và đồng ý (nam/nữ, có/không tai nghe).
   - Đo:
     - (a) nghe mù A/B: giống giọng không, có méo không;
     - (b) Whisper căn lời trên vocal đã đổi so với vocal gốc (số câu căn được, WER), dùng lại công cụ đo mốc lời;
     - (c) thời gian chạy trên mỗi phút audio.
   - Ngưỡng đi tiếp: người nghe nhận ra giọng mình, mất ≤ 1 câu căn được so với bản gốc.
2. Nếu PoC đạt: đóng gói thành GPU endpoint (vd Cog trên Replicate, hoặc AI app RunningHub nếu muốn giữ ví RunningHub). Endpoint nhận URL `vocals.wav` + `instrumental.wav` + mẫu giọng, đổi giọng + trộn + chuẩn hoá loudness, trả mp3. Worker chỉ gửi task và hỏi kết quả như cách đang làm với RunningHub.
3. Song song: hỏi RunningHub có định thêm endpoint tạo Suno Voice không. Nếu có, so B với A bằng cùng bộ bài.

### Luồng UX đề nghị (theo v3.2, bước "Giọng & tone" → thẻ "🎙 Giọng của tôi")

1. **Thu giọng (30–45 giây, trong app).**
   - Hát 3 đoạn ngắn 8–12 giây theo gợi ý (vd một câu ru, một câu Happy Birthday tiếng Việt, một câu tự chọn). Thu trực tiếp bằng micro, khuyên phòng yên tĩnh, không bật nhạc nền.
   - Trình duyệt kiểm ngay: đủ độ dài, không vỡ tiếng, tiếng ồn thấp, đo quãng giọng (v3.2 đã có), rồi cho nghe lại.
2. **Xác minh người thật.**
   - App hiện một câu ngẫu nhiên (vd "Hôm nay là thứ tư, số bảy hai chín"); khách đọc to, thu trực tiếp.
   - Server so khớp người nói giữa bản đọc và bản hát (speaker embedding, chạy cùng GPU endpoint) và kiểm lời đọc đúng câu (Whisper).
   - Không khớp thì không tạo giọng.
   - Không cho tải file lên làm mẫu chính. Nếu muốn cho tải lên, vẫn bắt đọc câu xác minh trực tiếp.
3. **Đồng ý.**
   - Ô tick, giữ nguyên câu của v3.2 ("Đây là giọng của chính tôi…"), thêm ý: không dùng giọng người khác, giọng chỉ dùng cho bài của tài khoản này.
   - Lưu nhật ký đồng ý: thời điểm, tài khoản, hash mẫu.
4. **Tạo bài.**
   - Suno chạy như bây giờ, với `vocalGender` và tone theo giọng khách, rồi chuyển giọng.
   - Màn chờ thêm bước "Đang chuyển sang giọng của bạn". Tổng thời gian ~2.5–4 phút, so với ~1.5 phút hiện nay.
5. **Kết quả.**
   - Nút chuyển "Giọng của tôi / Giọng ca sĩ mẫu" để so. Nếu bản đổi giọng hỏng thì vẫn còn bản gốc.
   - Vocal đã đổi dùng luôn cho đo mốc lời / karaoke (không phải tách lại).
6. **Quản lý giọng.**
   - Mỗi tài khoản 1 giọng mẫu, có nút xoá (xoá mẫu + embedding).
   - Tự xoá sau X ngày không dùng.
   - Mẫu giọng không công khai, không chia sẻ.

### Chống lạm dụng (giả giọng người khác)

- **Chặn chính:** thu trực tiếp + đọc câu ngẫu nhiên + so khớp người nói. Cách này chặn việc lấy bản thu của ca sĩ hay người khác làm mẫu. Suno Voices cũng dùng cách này.
- Mỗi tài khoản 1 giọng. Bài đổi giọng chỉ tải về sau khi mở khoá (đã có). Gắn metadata "AI-generated" vào file.
- Điều khoản: cấm dùng giọng người khác; có kênh báo cáo và gỡ.
- Pháp lý: giọng nói có thể bị coi là dữ liệu sinh trắc học (dữ liệu cá nhân nhạy cảm theo quy định bảo vệ dữ liệu cá nhân của Việt Nam; GDPR nếu có khách EU). Cần đồng ý rõ ràng, nói rõ mục đích, cho xoá. **Cần người pháp lý xác nhận, tao chưa kiểm.**

### Ước tính công làm (sau khi PoC đạt)

| Phần | Công |
|---|---|
| PoC Seed-VC local + đo | 1–2 ngày |
| GPU endpoint (đổi giọng + trộn + xác minh người nói), deploy | 2–3 ngày |
| Worker: stage mới sau Suno, dùng lại zip tách giọng, KV trạng thái, lỗi/thử lại, fallback về bản gốc | 2 ngày |
| UI thu giọng + xác minh + đồng ý (chép markup v3.2, làm mockup trước) | 2–3 ngày |
| Lưu/xoá mẫu giọng, nhật ký đồng ý, điều khoản | 1 ngày |
| Thử với vài giọng thật, chỉnh tham số | 2 ngày |
| **Tổng** | **~2–2.5 tuần** |

### Seed-VC có bên nào cho thuê API sẵn không (tra lại 2026-12-10)

- **Không thấy nhà cung cấp lớn nào host sẵn Seed-VC.** Đã tìm trên Replicate, fal, WaveSpeed, Segmind, Novita và Hugging Face Inference Providers. Repo gốc đã archive; trọng số vẫn ở HF `Plachta/Seed-VC`. **[tài liệu]**
- Replicate chỉ có model đổi giọng hát khác: Amphion SVC (`lucataco/singing_voice_conversion`, ~136 s/lần trên L40S) và RVC (cần train model cho từng giọng).
- API đổi giọng hát zero-shot có sẵn:
  - **S1 solutions**: zero-shot 10–30 s mẫu, quảng cáo từ $0.015/phút, không lưu dữ liệu. Nhà cung cấp nhỏ, chỉ có thông tin trên trang của họ, chưa rõ có ổn không.
  - **Kits.ai API**: có endpoint voice conversion và tách vocal, Splice mua lại 01/2026, tính phí theo gói tháng. Không rõ API còn được duy trì sau thương vụ.
- Thực tế nhất nếu muốn dùng Seed-VC: tự đóng gói và chạy serverless trả theo giây, ví dụ:
  - Replicate (Cog, deploy model riêng);
  - Modal / RunPod serverless.
  Model ~200M tham số, GPU nhỏ là chạy được. Phải đóng gói ~1 ngày, cold start vài chục giây đến vài phút.

### Chỗ chạy serverless (đề xuất: Modal)

| Nơi | Cách đóng gói | Giá GPU (tài liệu) | Ghi chú |
|---|---|---|---|
| **Modal** — đề xuất | Viết Python thuần, không cần Dockerfile; có sẵn web endpoint HTTPS cho Worker gọi | L4 ~$0.00022/s (~$0.80/h), T4 ~$0.00015/s (giảm giá 12/2026); cộng thêm CPU/RAM | Cold start nhanh nhờ snapshot bộ nhớ. Có ffmpeg trong image nên đổi giọng + trộn chung 1 lần gọi. Có credit miễn phí hằng tháng (chưa kiểm mức) |
| RunPod Serverless | Docker image + handler | Từ ~$0.58/h cho GPU 16 GB | Rẻ ngang Modal, phải tự build/push image |
| Replicate (Cog) | `cog.yaml` + `predict.py` | Tính theo giây | Model riêng (private) có cold start lâu và tính cả thời gian khởi động |
| RunningHub AI app (workflow ComfyUI có node Seed-VC) | Dựng workflow trên RunningHub | Trừ ví RunningHub | Giữ một ví, nhưng ngoài registry; chưa thấy node/app Seed-VC sẵn |

Ước tính trên Modal: mỗi bản ~60–90 s GPU L4, nên 2 bản ≈ **$0.03–0.05**. Đây là ước lượng; PoC local sẽ đo tốc độ thật.

## PoC Seed-VC local (2026-12-10, **[đã kiểm]**)

### Cách chạy

- Seed-VC bản clone ngày 2025-04-20 (checkpoint singing `DiT_seed_v2_uvit_whisper_base_f0_44k`, bật F0).
- Chạy trên RTX 3060 12 GB, venv Python 3.10, torch 2.4 cu121.
- Thư mục `out/seedvc` (gitignored); script đo và kết quả ở `out/svc/`.
- Nguồn: vocal tách của bài `34e19ae58f51` (giọng nam, trung vị F♯3, 2 phút).
- Mẫu giọng: `out/mureka/voice_sample.mp3` (28 s, giọng nam, trung vị F♯3), nên không cần dịch tông.
- Trộn lại bằng ffmpeg: `amix` + `loudnorm -14 LUFS`.

### Kết quả

- **Tốc độ:**
  - 30 bước: RTF 1.29, tức bài 2 phút mất ~157 s.
  - 50 bước: RTF 2.06.
  - Lần đầu tải model và nạp mất thêm ~3 phút.
- **Độ rõ lời:** OpenAI `whisper-1` nghe vocal tách riêng, so với lời bài theo từng từ (tính thô, cắt lời tham chiếu theo độ dài bản nghe được; ~$0.05 OpenAI).

| Vocal | WER | Sai phụ âm/vần (bỏ dấu) | Sai riêng dấu |
|---|---|---|---|
| Suno gốc | 26% | 22% | 4% |
| Seed-VC 30 bước | 40% | 31% | 9% |
| Seed-VC 50 bước | 45% | 39% | 6% |

### Nhận xét

- Đổi giọng làm lời kém rõ đi đáng kể: WER tăng ~14–19 điểm, lỗi dấu tăng.
  - Ví dụ: "trong mẹ chẳng hề phai" bị nghe thành "trong nghè trắng hê phê"; "nghỉ ngơi" thành "nhìn ơi".
  - Tăng số bước khuếch tán không giúp.
- **Chưa nghe đánh giá bằng tai** (độ giống giọng, méo). Chưa rõ mẫu giọng có phải giọng hát sạch không: nó lấy từ lần thử Mureka, có thể là giọng nói hoặc lẫn nền.
- Chưa thử: mẫu giọng hát sạch; giọng nữ / dịch tông; các bài khác; tham số `inference-cfg-rate`; Seed-VC v2 (`inference_v2.py`).
- Kết luận tạm: hướng A **chạy được về kỹ thuật**, nhưng với mẫu hiện có thì lời tiếng Việt kém rõ hơn bản Suno. Cần thử với mẫu giọng hát sạch trước khi quyết.

## Endpoint Modal (đã deploy 2026-12-10, **[đã kiểm]**)

### Thông tin chung

- Code: `tools/modal/svc_app.py`. Gói phụ thuộc ghim cứng trong `tools/modal/requirements.txt` (freeze từ venv PoC). Script gọi thử: `tools/modal/svc_test.py`.
- App Modal `solsongs-svc` trên account `nduydung`, GPU L4, tối đa 4 container, tắt sau 120 s rảnh.
  - Image có sẵn mọi checkpoint (tải lúc build), nên không phụ thuộc HF khi chạy.
- URL: `https://nduydung--solsongs-svc-api.us-east.modal.run`
- Xác thực: header `Authorization: Bearer <SVC_TOKEN>`.
  - Token nằm trong Modal secret `solsongs-svc` và trong `.dev.vars` (`SVC_TOKEN`).
  - Lên prod: `wrangler secret put SVC_TOKEN`.
  - Gọi không có token trả 401 (đã thử).
- Deploy lại: `modal deploy tools/modal/svc_app.py` (cần `modal token new` trên máy deploy).

### API cho worker

- `POST /submit`, body JSON:
  - `zipUrl`: URL zip của `mureka-ai/stem-song`; worker đã có (`freshStemZip`). Endpoint tự lấy `vocals.wav` + `instrumental.wav` trong zip.
  - Hoặc `vocalsUrl` + `beatUrl`: URL https bất kỳ (mp3/wav).
  - `refUrl`: URL https của mẫu giọng khách. Nhận mọi định dạng ffmpeg đọc được (webm/m4a/mp3/wav), chỉ dùng 25 s đầu.
  - Tuỳ chọn: `semitone` (mặc định 0; dịch tông khi giọng Suno khác quãng giọng khách), `steps` (30), `cfg` (0.7), `returnVocals` (true), `mixer` (1 = cách trộn cũ, 2 = `svc_mix.py`).
  - Trả `{"callId": "fc-..."}`.
- `GET /result/{callId}`:
  - 202 `{"status":"running"}` khi chưa xong.
  - 200 `{"status":"done","mix":<mp3 base64>,"vocals":<mp3 base64|null>,"stats":{...}}`.
  - 500 `{"status":"failed","error":"..."}`.
- `mix` là bản đã trộn, đã chuẩn hoá -14 LUFS. `vocals` là vocal đã đổi giọng, dùng cho đo mốc lời / karaoke.
- Mỗi lệnh chỉ nhận 1 bản; 2 bản Suno thì gửi 2 lệnh, chạy song song trên 2 container.
- File lớn quá 250 MB bị từ chối; chỉ nhận URL `https://`.

### Số đo thật (bài 2 phút, mẫu giọng 28 s)

| Lần | Tổng (từ lúc submit) | Tải input | Đổi giọng | Trộn |
|---|---|---|---|---|
| Lạnh (container mới) | 200 s | 5 s | 97 s | 5 s |
| Ấm | 102 s | 2 s | 90 s | 4 s |

- Khởi động lạnh tốn thêm ~90 s (nạp model lên GPU).
- **Đã bật GPU memory snapshot** (`enable_memory_snapshot` + `enable_gpu_snapshot`, thử nghiệm của Modal). Snapshot được chụp sau khi nạp model và chạy mồi 1 lần.
  - Đo 3 lần chạy lạnh, cách nhau ~3 phút. "Phần thêm" = tổng thời gian − thời gian xử lý.
  - Lần 1 (vừa chạy vừa tạo snapshot): tổng 157 s, phần thêm ~56 s.
  - Lần 2 (khôi phục từ snapshot): tổng 127 s, phần thêm ~22 s.
  - Lần 3 (khôi phục từ snapshot): tổng 160 s, phần thêm ~60 s.
  - Log Modal xác nhận lần 2–3 có "Restoring Function from memory snapshot".
  - Nghĩa là cold start giảm từ ~93 s xuống **~20–60 s**, dao động nhiều. Có thể do chờ cấp GPU hoặc tốc độ khôi phục khác nhau giữa các máy; chưa tách được nguyên nhân.
- Bài 3 phút ước tính ~140 s đổi giọng.
- Giá ước tính: L4 ~$0.00022/s, nên ~100–200 s ≈ **$0.02–0.05 mỗi bản**, cộng thêm CPU/RAM nhỏ. Chưa đối chiếu hoá đơn Modal.
- Chất lượng: WER Whisper của vocal ra từ Modal 31% (Suno gốc 26%, local 40%); chênh lệch là do khuếch tán có ngẫu nhiên. Cùng mẫu giọng như PoC.

## Lưu ý cho khách khi thu mẫu giọng

### Chữ hiện trên màn thu (đề xuất)

- Hát một đoạn tiếng Việt bạn thuộc, **không bật nhạc**, khoảng 20–30 giây.
- Hát bằng giọng tự nhiên, thoải mái, đừng gào hay hát thì thầm.
- Ngồi trong phòng yên tĩnh, tắt quạt/điều hoà nếu được, tránh phòng tắm hay phòng trống vang.
- Cầm điện thoại cách miệng khoảng một gang tay (~20 cm), giữ nguyên khoảng cách suốt lúc hát.
- Tắt chế độ karaoke, hiệu ứng, autotune. Không dùng tai nghe Bluetooth làm micro.
- Chỉ một người hát, không có người nói chen.
- Thu xong hãy nghe lại; nếu có tiếng ồn hay bị rè thì thu lại.

### Vì sao (theo cách Seed-VC hoạt động)

- Seed-VC chỉ dùng ~25–30 s đầu của mẫu, nên thu dài hơn không giúp gì, mà ngắn quá (< 10 s) thì giọng kém giống.
- Mẫu phải là **giọng hát**: giọng nói thường làm âm sắc khi hát kém giống.
- Mọi thứ có trong mẫu (vang phòng, ồn, nhạc nền, hiệu ứng) sẽ bị "học" vào giọng và xuất hiện trong bài.
- Quãng giọng của mẫu dùng để chọn giới tính giọng Suno (`vocalGender`) và tone bài. Bài nằm trong quãng của khách thì không phải dịch tông, kết quả tự nhiên hơn.

### App tự kiểm trước khi nhận mẫu (trong trình duyệt)

- Độ dài 15–40 s; phần có giọng hát ≥ 60%.
- Không vỡ tiếng: mẫu chạm 0 dBFS ít hơn 0.1% thời lượng. Âm lượng đủ lớn: RMS > -30 dBFS.
- Ồn nền thấp: đo ở các đoạn nghỉ giữa câu.
- Có cao độ ổn định (đang hát, không phải nói). v3.2 đã có phần phân tích quãng giọng, dùng lại để lấy quãng giọng và chọn tone.
- Phía server (tuỳ chọn): kiểm có nhạc nền không, so khớp người nói với câu đọc xác minh (xem phần chống lạm dụng).
- Không đạt thì nói rõ lý do (vd "Hơi ồn, bạn thử thu ở chỗ yên tĩnh hơn") và cho thu lại.

## Chưa biết / cần kiểm

- Chất lượng Seed-VC trên giọng Suno tiếng Việt (PoC sẽ trả lời).
- Giá và thời gian GPU thật trên nhà cung cấp chọn (cold start Replicate với model tự đóng gói có thể vài phút).
- Suno Voices: hát tiếng Việt có giống giọng không, điều khoản thương mại khi đi qua wrapper.
- ElevenLabs Voice Changer có giữ cao độ khi hát không (có thể thử trong PoC nếu có key).

## Nguồn

- RunningHub developer kit: `model-registry.public.json`, `pricing.public.json`, `capabilities.md` — https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/tree/main/developer-kit
- Suno v5.5 (Voices, Custom Models): https://suno.com/blog/v5-5 , https://help.suno.com/en/articles/11362305
- Unifically Suno Voice API: https://unifically.com/models/suno-voice
- Seed-VC: https://github.com/Plachtaa/seed-vc (README, EVAL.md)
- R2-SVC (zero-shot SVC dựa trên Seed-VC): https://arxiv.org/abs/2510.20677
- VLSP 2025 Vietnamese voice conversion: https://aclanthology.org/2025.vlsp-1.13
- ElevenLabs Voice Changer: https://elevenlabs.io/docs/overview/capabilities/voice-changer
- ElevenLabs Music API: https://elevenlabs.io/music-api
- Kits.ai API: https://kits.ai/api
- Replicate SVC / RVC: https://replicate.com/lucataco/singing_voice_conversion , https://replicate.com/replicate/rvc-trainer
