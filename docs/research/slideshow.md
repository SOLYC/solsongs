# Video ảnh kỷ niệm (slideshow) — đề xuất kỹ thuật

Trạng thái: **đề xuất + mockup, đã chốt phương án 2026-12-19, chờ "ok" mockup để code**. Mockup: `mockups/slideshow.html` (xem ở `http://localhost:5180/mockups/slideshow.html`).

Khách đã mở khoá bài hát mua thêm một video: ảnh của chính họ chạy theo bài hát, có lời chạy theo mốc đã đo. Là lựa chọn mua thêm cạnh tải chất lượng cao, acoustic, karaoke.

## Đã chốt (2026-12-19)

| Câu hỏi | Quyết định |
|---|---|
| Giá | **99.000 ₫** (`PRICES.slideshow`) |
| Số ảnh | **Tối đa 30**, tối thiểu 5 |
| Video khách tải lên | **Không nhận**, chỉ ảnh |
| Render | **Server, Modal CPU + ffmpeg**; trình duyệt chỉ xem trước |
| Khung | **Cả 9:16 và 16:9** |
| Người nhận tải MP4 | **Có** (trên trang `/s/`) |
| Số lần tạo | **3 lần** mỗi bài là đủ |

## Đang có thì dùng lại được gì

| Phần | Ở đâu | Dùng lại |
|---|---|---|
| Video lyric 9:16 vẽ canvas, xuất MediaRecorder | `src/web/lyricVideo.ts`, `Album.tsx` (xuất 720×1280) | Hàm vẽ lời từng chữ, logo, `recorderMime()`; chính là trình xem trước |
| Video karaoke (canvas 1280×720, chữ tô theo mốc từng chữ) | `KaraokeBox.tsx`, `karaoke.ts` | Cách vẽ 2 dòng lời, chờ mốc đo thật (`measuring/measured/estimated`) |
| Mốc lời đo thật (đầu câu + từng chữ) | `GET /api/orders/:id/timing`, `lyricSync.ts` | Điểm đổi ảnh + chữ chạy |
| Mua thêm sau khi mở khoá | `POST /api/orders/:id/karaoke`, cột `karaoke_paid`, `PRICES` | Cùng khuôn: cột `slideshow_paid`, `POST /api/orders/:id/slideshow`, ô chọn ở paywall |
| Job chạy ngoài Cloudflare có hàng đợi | Modal `tools/modal/svc_app.py` (đổi giọng), hỏi kết quả qua `advance`/cron | Cùng khuôn cho render ffmpeg |
| File lớn chia phần trong KV | `beatpart/<id>/<take>/<i>` (16 MB/phần) | Lưu MP4 kết quả |
| Ghép MV phía server | Chưa có (`assemble_timeline.py` chỉ là công cụ local ffmpeg) | Tham khảo lệnh ffmpeg |

## 1. Render ở đâu

**Đề xuất: xem trước trên trình duyệt, file MP4 render phía server (Modal, CPU, ffmpeg).**

- **Xem trước** = canvas trên trình duyệt, phát ngay khi khách sắp ảnh xong, dùng chung code vẽ của video lyric. Không tốn gì, không phải chờ.
- **File tải về** = server: trình duyệt gửi "kế hoạch" (`slideshow.json`: thứ tự ảnh, khung cắt, điểm đổi ảnh, kiểu chuyển cảnh, bật/tắt lời), worker gửi job sang Modal, Modal tải ảnh + nhạc + mốc lời, ffmpeg dựng MP4 H.264/AAC, trả về, worker cắt phần lưu KV.

Vì sao không xuất bằng MediaRecorder như video lyric:

| | MediaRecorder (trình duyệt) | Server (Modal ffmpeg) |
|---|---|---|
| Thời gian | Bằng độ dài bài (~3 phút), **phải giữ tab hiện trên màn hình** | ~1–2 phút, đóng tab được, có email báo xong |
| Điện thoại | iPhone Safari chưa thử; tab tắt màn hình là hỏng | Không phụ thuộc máy khách |
| File | MP4 hoặc WebM tuỳ trình duyệt, ~25 MB/phút (đo: 2 phút = 51 MB) | MP4 H.264 chuẩn, ~3 Mbps ≈ 70 MB cho 3 phút ở 720p; Zalo/TikTok nhận |
| Người nhận | Không có file trên server để phát trên `/s/` | File có sẵn để phát trên trang người nhận |
| Chi phí | 0 | ~$0.01–0.03/video (ước tính, chưa đo) |

Cloudflare Workers không chạy được ffmpeg, Containers cần gói Paid; Modal đã có sẵn tài khoản và khuôn job (`svc_app.py`), nên thêm 1 function CPU (`solsongs-slides`, image có ffmpeg) là nhỏ nhất.

Phương án dự phòng (nếu chưa muốn thêm Modal function): bản đầu xuất bằng MediaRecorder như Album, chấp nhận các hạn chế ở bảng trên. Kế hoạch `slideshow.json` giữ nguyên, sau chuyển sang server không đổi giao diện.

**Rủi ro lệch hình:** xem trước (canvas) và file (ffmpeg) là 2 bộ vẽ. Giữ hiệu ứng đơn giản (Ken Burns tuyến tính, mờ chéo, cắt thẳng, chữ 1 dòng) để 2 bên giống nhau; chữ lời render bằng phụ đề ASS (`\kf` tô từng chữ) với cùng font Be Vietnam Pro.

## 2. Ảnh: lưu ở đâu, giới hạn

- **Lưu KV `BLOBS`** (token chưa có quyền R2): `slide/<order>/<n>`. Trình duyệt thu nhỏ trước khi tải: cạnh dài 1920 px, JPEG chất lượng 0,85 → ~0,3–0,8 MB/ảnh, xa giới hạn 25 MB của KV. Xoay theo EXIF và bỏ EXIF (vị trí GPS) ngay lúc thu nhỏ.
- **Giới hạn đề xuất:** tối thiểu 5 ảnh, **tối đa 30 ảnh** (bài ~3 phút → trung bình ~6 giây/ảnh; nhiều hơn thì mỗi ảnh lướt quá nhanh). Tệp gốc tối đa 20 MB/ảnh; JPG, PNG, WebP. HEIC: Safari trên iPhone tự đổi sang JPEG khi chọn ảnh; Chrome trên Windows không đọc được HEIC thì báo khách đổi định dạng.
- **Khung cắt:** mặc định giữa ảnh, lệch lên 1/3 trên (mặt người thường ở đó). Khách chạm vào ảnh để chọn "điểm chính", Ken Burns tiến về điểm đó. Chưa dùng nhận diện khuôn mặt (API trình duyệt không phổ biến; có thể thêm sau ở Modal).
- **Thời hạn:** giữ cùng đơn. Xoá tài khoản (cron trong `privacy.ts`) phải xoá thêm tiền tố `slide/`, `slidemp4/`. Gói "Tải dữ liệu" nên kèm ảnh khách đã tải.

## 3. Video khách tải lên

**Không nhận** (đã chốt). Chỉ nhận ảnh. Ô chọn tệp chỉ nhận ảnh; khách kéo video vào thì báo nhẹ "Hiện chỉ nhận ảnh".

## 4. Lời bài hát

- Có, **bật mặc định, khách tắt được**. Một dòng ở 1/4 dưới khung, chữ đang hát tô vàng theo mốc từng chữ, như karaoke/video lyric. Nền mờ dưới chữ để đọc được trên mọi ảnh.
- Dùng mốc **đo thật**. Như karaoke: nút "Tạo video" chờ đo xong ("Đang khớp lời…"); đo không được thì dùng mốc ước lượng và ghi chú cho khách, hoặc khách tắt lời.
- Không hiện chữ lúc nhạc dạo; tên bài + "Dành tặng …" hiện ở 4 giây đầu, logo Solsong nhỏ góc dưới (giống video lyric).

## 5. Chuyển cảnh

- **Điểm đổi ảnh theo câu hát**: lấy mốc đầu câu đã đo (`lineTimes`). Mỗi ảnh giữ 1 hoặc 2 câu tuỳ số ảnh / số câu; nhạc dạo, gian tấu chia đều. Như vậy ảnh đổi đúng lúc vào câu, cảm giác "theo nhạc" mà không cần dò phách.
- Dò phách (`beat_map`) chưa có trong hệ thống (HANDOFF: "chưa làm so với CAM"). Có BPM trong style tags nên có thể làm tròn điểm đổi ảnh tới phách gần nhất; để bản sau.
- **Ken Burns** mọi ảnh: phóng 1,00 → 1,10 (chậm) hoặc 1,00 → 1,18 (nhanh), trượt về "điểm chính"; ảnh liền nhau đổi chiều (vào/ra) cho đỡ đều.
- **3 kiểu** cho khách chọn (đặt tên theo cảm giác, không theo kỹ thuật):
  - *Dịu dàng*: mờ chéo 0,8 s, Ken Burns chậm. Hợp ballad, bolero, nhạc cho bố mẹ.
  - *Sôi động*: cắt thẳng đúng đầu câu, Ken Burns nhanh, điệp khúc đổi ảnh mỗi nửa câu. Hợp pop, EDM, rap.
  - *Polaroid*: ảnh trong khung polaroid trên nền mờ của chính ảnh đó, khung mới trượt vào hơi nghiêng. Giống phong cách Album hiện có.
- Gợi ý kiểu theo thể loại bài (đã có trong đơn), khách đổi được.

## 6. Xuất file

- **Mặc định 9:16, 720×1280, 30 fps** (Zalo, TikTok, Reels, Story).
- Và **16:9, 1280×720** (YouTube, TV, chiếu trong tiệc). Khách chọn khung trong màn chỉnh; làm thêm bản khung kia từ cùng ảnh và kế hoạch **không tính lượt** (chỉ lần sửa ảnh rồi tạo lại mới tính).
- 1080p: để sau (file ~2,25 lần lớn hơn, chưa cần cho Zalo).
- Ảnh khác tỉ lệ khung: lấp đầy + cắt theo "điểm chính"; ảnh ngang trong khung dọc (và ảnh dọc trong khung ngang) ở kiểu Dịu dàng/Sôi động dùng nền mờ của chính ảnh để không cắt mất người.
- Nhạc: bản đang gửi đi của đơn (`chosen`), MP3 gốc trong KV, mã hoá AAC 192 kbps.

## 7. Chi phí và thời gian (ước tính, chưa đo)

| Mục | Ước tính mỗi video |
|---|---|
| Modal CPU 4 nhân, ffmpeg ~60–120 s cho bài 3 phút 720p | ~$0.005–0.02 |
| Modal khởi động lạnh | 10–30 s |
| Tải ảnh từ worker sang Modal, trả MP4 về | Không tính tiền đáng kể |
| KV lưu trữ: 30 ảnh × 0,5 MB + MP4 ~70 MB (dọc) + ~70 MB (ngang, nếu tạo) | ~85–155 MB/đơn; KV $0.50/GB-tháng → ~$0.04/tháng/đơn khi ở gói Paid. Gói Free giới hạn 1 GB tổng |
| Đo mốc lời | Thường đã có (đo lúc mở khoá); nếu chưa thì ~$0.07 |
| **Tổng** | **~$0.02–0.10/video** + lưu trữ |
| **Thời gian khách chờ** | **~1,5–3 phút** từ lúc bấm "Tạo video" |

Rủi ro chính về chi phí là **dung lượng KV** (không phải tính toán): 100 video ≈ 8,5–15 GB. Nên xoá MP4 sau 30 ngày không tải (render lại được từ ảnh + kế hoạch), hoặc chuyển MP4 sang R2 khi có quyền. Cần quyết khi lên gói Paid.

## 8. Ai được xem

- **Chủ bài**: xem, sửa, tạo lại, tải MP4 trong trang bài hát (cần đăng nhập đúng tài khoản hoặc `X-Order-Token`, như các API mua thêm khác).
- **Người nhận qua link `/s/<code>`**: nếu chủ bài bật "Hiện video ảnh trên trang người nhận" (mặc định bật), khung video lyric 9:16 trên trang nghe thay bằng video ảnh. **Người nhận tải được MP4** (đã chốt), không phụ thuộc gói tải về, vì video ảnh đã là món mua riêng.
- Link chia sẻ ai có cũng mở được, nên ảnh trong video coi như **công khai với người có link**. Ghi rõ ở màn tải ảnh.
- File ảnh/MP4 phục vụ qua đường có chữ ký (`/api/media/...` như nghe thử), không lộ khoá KV.
- Album `/a/`: chưa đổi; sau có thể phát video ảnh của từng bài.

## 9. Luồng và API dự kiến

1. Mua: ô "Thêm video ảnh kỷ niệm" ở paywall (`unlock` nhận `slideshow`) hoặc dòng khoá trong thẻ "Đã mở khoá" (`POST /api/orders/:id/slideshow` thanh toán).
2. Màn chỉnh (`?slides=<order>` hoặc mở trong trang bài hát): tải ảnh (`POST /api/orders/:id/slides` multipart từng tệp), sắp xếp kéo thả, chọn điểm chính, chọn kiểu, khung, bật lời, xem trước.
3. "Tạo video" → `POST /api/orders/:id/slideshow/render {plan}` → trạng thái KV `slidejob/<order>`: `queued → rendering → ready | failed`; `GET /api/orders/:id` và cron hỏi Modal như `myVoice.ts`. Lỗi thử lại 1 lần, không tính lượt.
4. Xong: email "Video ảnh đã sẵn sàng" (dùng SMTP đang có), màn kết quả có trình phát, tải MP4, sửa lại.
5. **Sửa và tạo lại: tối đa 3 lần render** mỗi đơn (chi phí nhỏ, nhưng chặn lạm dụng).
6. Dữ liệu: cột `orders.slideshow_paid` (0/1) + `orders.slideshow` (JSON: ảnh, kế hoạch, lượt render, trạng thái, bật trên `/s/`). Migration mới.

`?mock=1`: ảnh mẫu có sẵn, render giả (chờ 5 giây rồi trả MP4 mẫu tĩnh trong `public/`), không gọi Modal.

## 10. Khối lượng ước tính

- Ảnh + kế hoạch + xem trước canvas + mua/mở khoá: ~3–4 ngày.
- Modal function ffmpeg + job + lưu KV theo phần + email: ~2–3 ngày.
- Trang người nhận + quyền riêng tư (xoá, tải dữ liệu): ~1 ngày.

## Đo thật (2026-12-19, `modal serve`)

- Bài 192 s, 6 ảnh, Polaroid 9:16 720×1280: từ lúc bấm đến lúc xong ~2 phút 20 giây (dựng trên Modal ~2 phút, 4 CPU). MP4 8,9 MB (không phải ~70 MB như ước tính: ảnh tĩnh nén tốt).
- Trên máy (ffmpeg 8, Pillow 12): 50 s video mất 10–19 s tuỳ kiểu.

## Còn mở

- Gói gộp (mở khoá + video ảnh) có giảm giá không: chưa hỏi, bản đầu cộng giá thường.
- Xoá MP4 sau bao lâu không tải để giảm dung lượng KV: quyết khi lên gói Workers Paid.
