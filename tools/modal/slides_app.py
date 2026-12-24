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


@app.function(volumes={VOL: vol}, secrets=[modal.Secret.from_name('solsongs-svc')], max_containers=4)
@modal.asgi_app()
def api():
    import hmac
    import os
    import re
    import shutil
    import time
    from fastapi import FastAPI, Header, HTTPException, Request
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
