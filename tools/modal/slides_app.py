"""SolSongs "Video ảnh kỷ niệm": dựng MP4 từ ảnh khách + bài hát + phụ đề lời (CPU, ffmpeg). Bộ dựng: slides_render.py.

Deploy:  modal deploy tools/modal/slides_app.py
Secret:  dùng chung secret `solsongs-svc` (SVC_TOKEN) với app đổi giọng; worker gửi `Authorization: Bearer <SVC_TOKEN>`.

Worker đẩy file lên (không cần worker có URL công khai, chạy được cả khi dev local):
  PUT    /job/{job}/file/{name}   body = bytes (ảnh, audio, subs.ass, plan.json), tối đa 30 MB
  POST   /job/{job}/render        -> {"callId": "..."}
  GET    /job/{job}/result?call=  -> 202 {"status": "running"} | 500 {"status": "failed", "error"} |
                                     200 {"status": "done", "size", "parts", "stats"}
  GET    /job/{job}/out/{i}       -> phần i (16 MB) của out.mp4
  DELETE /job/{job}               -> xoá thư mục job
  POST   /mp3                     body = bytes một bài hát định dạng bất kỳ -> bytes mp3 (422 nếu file hỏng)
  POST   /stem?ref=đơn/bản        body = bytes bài hát -> {"callId"}: tách giọng hát (dự phòng khi RunningHub bận)
  GET    /stem/{call}             -> 202 | 200 WAV 16 kHz mono, header 44 byte | 422 tách lỗi
  POST   /listen?ref=đơn/bản      multipart: file (WAV 16 kHz mono), hint (lời bài), pieces (JSON [[đầu, cuối]]) -> {"callId"}
  GET    /listen/{call}           -> 202 | 200 {"words", "again", "sec"} | 422 nghe lỗi
File nằm trên Volume `solsongs-slides`, job xoá sau khi worker chép xong (hoặc sau 2 ngày khi dọn).
"""
from pathlib import Path

import modal

APP_NAME = 'solsongs-slides'
PART = 16 * 1024 * 1024
MAX_FILE = 30 * 1024 * 1024
FONTS = {
    'BeVietnamPro-Bold.ttf': 'https://github.com/google/fonts/raw/main/ofl/bevietnampro/BeVietnamPro-Bold.ttf',
    'BeVietnamPro-Regular.ttf': 'https://github.com/google/fonts/raw/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf',
    'Lora.ttf': 'https://github.com/google/fonts/raw/main/ofl/lora/Lora%5Bwght%5D.ttf',
}

image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg', 'curl')
    .pip_install('pillow==12.2.0', 'fastapi[standard]')
    .run_commands('mkdir -p /fonts', *[f"curl -sSL -o /fonts/{n} '{u}'" for n, u in FONTS.items()])
    .add_local_file(str(Path(__file__).parent / 'slides_render.py'), '/root/slides_render.py')
)



def _fetch_demucs():
    from demucs.pretrained import get_model
    get_model('htdemucs')


stem_image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg')
    .pip_install('torch==2.4.0', 'torchaudio==2.4.0', index_url='https://download.pytorch.org/whl/cu121')
    .pip_install('demucs==4.0.1', 'numpy<2')
    .run_function(_fetch_demucs)
)


WHISPER = 'large-v2'  # cùng model với whisper-1 của OpenAI (tắt 2027-02-26); v3 hay bịa chữ với bài hát


def _fetch_whisper():
    from faster_whisper import download_model
    download_model(WHISPER)


listen_image = (
    modal.Image.debian_slim(python_version='3.11')
    .pip_install('faster-whisper==1.2.1', 'numpy<2', 'nvidia-cublas-cu12==12.4.5.8', 'nvidia-cudnn-cu12==9.1.0.70')
    .env({'LD_LIBRARY_PATH': ':'.join(f'/usr/local/lib/python3.11/site-packages/nvidia/{x}/lib' for x in ('cublas', 'cudnn'))})
    .run_function(_fetch_whisper)
)

app = modal.App(APP_NAME, image=image)
vol = modal.Volume.from_name('solsongs-slides', create_if_missing=True)
VOL = '/vol'


def _job_dir(job: str) -> str:
    import re
    if not re.fullmatch(r'[a-z0-9]{8,64}', job):
        raise ValueError('job không hợp lệ')
    return f'{VOL}/jobs/{job}'


@app.function(cpu=4.0, memory=4096, timeout=900, max_containers=8, volumes={VOL: vol})
def render(job: str) -> dict:
    import os
    import sys
    sys.path.insert(0, '/root')
    from slides_render import render as run
    vol.reload()
    d = _job_dir(job)
    out = f'{d}/out.mp4'
    stats = run(d, out, fonts_dir='/fonts')
    vol.commit()
    size = os.path.getsize(out)
    return {'size': size, 'parts': (size + PART - 1) // PART, 'stats': stats}


@app.function(cpu=2.0, timeout=120, max_containers=8)
def to_mp3(data: bytes) -> bytes | None:
    """Đổi bài hát sang mp3 192k. None: ffmpeg không đọc được file."""
    import subprocess
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        Path(f'{d}/in').write_bytes(data)
        r = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{d}/in', '-map', '0:a:0', '-map_metadata', '-1',
                            '-c:a', 'libmp3lame', '-b:a', '192k', f'{d}/out.mp3'], capture_output=True, timeout=90)
        if r.returncode:
            print(r.stderr.decode(errors='replace')[-500:])
            return None
        return Path(f'{d}/out.mp3').read_bytes()


@app.function(image=stem_image, gpu='T4', timeout=300, max_containers=4)
def to_vocals(data: bytes, ref: str = '') -> bytes | None:
    """Giọng hát tách bằng Demucs, WAV 16 kHz mono cho Whisper. None: không đọc được file. `ref`: đơn/bản, chỉ để ghi log."""
    import time
    t0 = time.time()

    def log(m):
        print(f'stem {ref or "?"} {time.time() - t0:.1f}s {m}', flush=True)
    log(f'nhận {len(data)} byte')
    import io
    import subprocess
    import tempfile
    import wave
    import numpy as np
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    # Qua file tạm, không qua pipe: ffmpeg đọc mp3 từ pipe:0 trong container này treo không kết thúc
    def ff(*args):
        r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *args], stdin=subprocess.DEVNULL, capture_output=True, timeout=90)
        if r.returncode:
            log('ffmpeg lỗi: ' + r.stderr.decode(errors='replace')[-500:])
        return r.returncode == 0

    with tempfile.TemporaryDirectory() as d:
        Path(f'{d}/in').write_bytes(data)
        if not ff('-i', f'{d}/in', '-map', '0:a:0', '-f', 'f32le', '-ar', '44100', '-ac', '2', f'{d}/song.f32'):
            return None
        x = torch.from_numpy(np.fromfile(f'{d}/song.f32', np.float32).reshape(-1, 2).T.copy())
        if x.shape[1] < 44100:
            log('bài ngắn hơn 1 giây')
            return None
        log(f'đọc xong, bài {x.shape[1] / 44100:.0f}s, cuda={torch.cuda.is_available()}')
        model = get_model('htdemucs').eval()
        mean, std = x.mean(), x.std() + 1e-8
        with torch.no_grad():
            out = apply_model(model, ((x - mean) / std)[None], device='cuda', split=True, overlap=0.25)[0]
        voice = out[model.sources.index('vocals')] * std + mean
        log('tách xong')
        voice.cpu().numpy().T.astype(np.float32).tofile(f'{d}/voice.f32')
        if not ff('-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', f'{d}/voice.f32', '-f', 's16le', '-ar', '16000', '-ac', '1', f'{d}/voice.pcm'):
            raise RuntimeError('ffmpeg không ghi được giọng tách')
        pcm = Path(f'{d}/voice.pcm').read_bytes()
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(pcm)
    log('xong')
    return buf.getvalue()


def heard_share(words: list, hint: str) -> float:
    """Bao nhiêu phần lời bài nghe ra được, đúng thứ tự."""
    import re
    from difflib import SequenceMatcher

    def norm(text):
        return re.findall(r'\w+', text.lower())
    want = norm(hint)
    got = norm(' '.join(w['word'] for w in words))
    return sum(m.size for m in SequenceMatcher(None, want, got, autojunk=False).get_matching_blocks()) / (len(want) or 1)


# L4 chỉ dùng khi Modal hết T4: chờ quá 5 phút thì worker bỏ, chỉ còn Cloudflare
@app.cls(image=listen_image, gpu=['T4', 'L4'], timeout=300, max_containers=4, scaledown_window=30)
class Listener:
    @modal.enter()
    def load(self):
        from faster_whisper import WhisperModel
        self.model = WhisperModel(WHISPER, device='cuda', compute_type='float16')

    @modal.method()
    def words(self, wav: bytes, hint: str, pieces: list, ref: str = '') -> dict:
        """Mốc từng chữ của giọng đã tách. Nghe ra dưới 80% lời thì nghe lại riêng các đoạn có giọng (`again`)."""
        import time
        import numpy as np
        pcm = np.frombuffer(wav[44:], np.int16).astype(np.float32) / 32768
        t0 = time.time()

        def listen(a, b):
            segs, _ = self.model.transcribe(pcm[int(a * 16000):int(b * 16000)], language='vi', beam_size=5,
                                            initial_prompt=hint or None, word_timestamps=True)
            return [{'word': w.word.strip(), 'start': round(float(w.start + a), 3), 'end': round(float(w.end + a), 3)} for s in segs for w in s.words]
        words = listen(0, len(pcm) / 16000)
        share = heard_share(words, hint)
        again = [w for a, b in pieces for w in listen(a, b)] if share < 0.8 and pieces else None
        sec = time.time() - t0
        print(f'listen {ref or "?"} {sec:.1f}s, bài {len(pcm) / 16000:.0f}s, {len(words)} chữ, khớp {share:.0%}, nghe lại {len(again) if again is not None else "không"}', flush=True)
        return {'words': words, 'again': again, 'sec': round(sec, 1)}


@app.function(volumes={VOL: vol}, secrets=[modal.Secret.from_name('solsongs-svc')], max_containers=4)
@modal.asgi_app()
def api():
    import hmac
    import json
    import os
    import re
    import shutil
    import time
    from fastapi import FastAPI, File, Form, Header, HTTPException, Request
    from fastapi.responses import JSONResponse, Response

    web = FastAPI()

    def check(auth):
        want = f"Bearer {os.environ['SVC_TOKEN']}"
        if not auth or not hmac.compare_digest(auth, want):
            raise HTTPException(401, 'unauthorized')

    def job_dir(job):
        try:
            return _job_dir(job)
        except ValueError:
            raise HTTPException(400, 'job không hợp lệ')

    def sweep_old():
        # Dọn job bỏ dở quá 2 ngày
        root = f'{VOL}/jobs'
        if not os.path.isdir(root):
            return
        for name in os.listdir(root):
            p = f'{root}/{name}'
            if time.time() - os.path.getmtime(p) > 2 * 86400:
                shutil.rmtree(p, ignore_errors=True)

    @web.post('/mp3')
    async def mp3(request: Request, authorization: str | None = Header(None)):
        check(authorization)
        body = await request.body()
        if len(body) > MAX_FILE:
            raise HTTPException(413, 'file quá lớn')
        out = await to_mp3.remote.aio(body) if body else None
        if not out:
            raise HTTPException(422, 'không đọc được file nhạc')
        return Response(content=out, media_type='audio/mpeg')

    @web.post('/stem')
    async def stem(request: Request, ref: str = '', authorization: str | None = Header(None)):
        check(authorization)
        body = await request.body()
        if not body or len(body) > MAX_FILE:
            raise HTTPException(413 if body else 422, 'file không hợp lệ')
        ref = re.sub(r'[^A-Za-z0-9_/-]', '', ref)[:80]
        call = await to_vocals.spawn.aio(body, ref)
        print(f'stem {ref} gửi việc {call.object_id}', flush=True)
        return {'callId': call.object_id}

    @web.get('/stem/{call}')
    async def stem_result(call: str, authorization: str | None = Header(None)):
        check(authorization)
        if not re.fullmatch(r'fc-[A-Za-z0-9]{8,64}', call):
            raise HTTPException(404, 'không có việc này')
        try:
            out = await modal.FunctionCall.from_id(call).get.aio(timeout=0)
        except TimeoutError:
            return JSONResponse({'status': 'running'}, 202)
        except Exception as e:
            print(f'stem {call} lỗi', repr(e)[:300], flush=True)
            raise HTTPException(422, f'tách giọng lỗi: {repr(e)[:200]}')
        if not out:
            raise HTTPException(422, 'không đọc được file nhạc')
        return Response(content=out, media_type='audio/wav')

    @web.post('/listen')
    async def listen(file: bytes = File(...), hint: str = Form(''), pieces: str = Form('[]'), ref: str = '', authorization: str | None = Header(None)):
        check(authorization)
        if len(file) <= 44 or len(file) > MAX_FILE or file[:4] != b'RIFF':
            raise HTTPException(422, 'file không hợp lệ')
        try:
            cut = [[float(a), float(b)] for a, b in json.loads(pieces)][:60]
        except (ValueError, TypeError):
            raise HTTPException(422, 'pieces không hợp lệ')
        ref = re.sub(r'[^A-Za-z0-9_/-]', '', ref)[:80]
        call = await Listener().words.spawn.aio(file, hint[:2000], cut, ref)
        print(f'listen {ref} gửi việc {call.object_id}', flush=True)
        return {'callId': call.object_id}

    @web.get('/listen/{call}')
    async def listen_result(call: str, authorization: str | None = Header(None)):
        check(authorization)
        if not re.fullmatch(r'fc-[A-Za-z0-9]{8,64}', call):
            raise HTTPException(404, 'không có việc này')
        try:
            return await modal.FunctionCall.from_id(call).get.aio(timeout=0)
        except TimeoutError:
            return JSONResponse({'status': 'running'}, 202)
        except Exception as e:
            print(f'listen {call} lỗi', repr(e)[:300], flush=True)
            raise HTTPException(422, f'nghe lời lỗi: {repr(e)[:200]}')

    @web.put('/job/{job}/file/{name}')
    async def put_file(job: str, name: str, request: Request, authorization: str | None = Header(None)):
        check(authorization)
        if not re.fullmatch(r'[A-Za-z0-9_.-]{1,64}', name) or name.startswith('.') or name == 'out.mp4':
            raise HTTPException(400, 'tên file không hợp lệ')
        body = await request.body()
        if len(body) > MAX_FILE:
            raise HTTPException(413, 'file quá lớn')
        d = job_dir(job)
        os.makedirs(d, exist_ok=True)
        with open(f'{d}/{name}', 'wb') as f:
            f.write(body)
        vol.commit()
        return {'ok': True, 'size': len(body)}

    @web.post('/job/{job}/render')
    def start(job: str, authorization: str | None = Header(None)):
        check(authorization)
        d = job_dir(job)
        vol.reload()
        if not os.path.isfile(f'{d}/plan.json'):
            raise HTTPException(400, 'thiếu plan.json')
        sweep_old()
        vol.commit()
        call = render.spawn(job)
        return {'callId': call.object_id}

    @web.get('/job/{job}/result')
    def result(job: str, call: str, authorization: str | None = Header(None)):
        check(authorization)
        job_dir(job)
        fc = modal.FunctionCall.from_id(call)
        try:
            out = fc.get(timeout=0)
        except TimeoutError:
            return JSONResponse({'status': 'running'}, status_code=202)
        except Exception as e:  # lỗi khi dựng
            return JSONResponse({'status': 'failed', 'error': str(e)[:500]}, status_code=500)
        return {'status': 'done', **out}

    @web.get('/job/{job}/out/{i}')
    def part(job: str, i: int, authorization: str | None = Header(None)):
        check(authorization)
        d = job_dir(job)
        vol.reload()
        p = f'{d}/out.mp4'
        if not os.path.isfile(p) or i < 0:
            raise HTTPException(404, 'chưa có file')
        with open(p, 'rb') as f:
            f.seek(i * PART)
            data = f.read(PART)
        if not data:
            raise HTTPException(404, 'hết file')
        return Response(content=data, media_type='application/octet-stream')

    @web.delete('/job/{job}')
    def remove(job: str, authorization: str | None = Header(None)):
        check(authorization)
        shutil.rmtree(job_dir(job), ignore_errors=True)
        vol.commit()
        return {'ok': True}

    return web
