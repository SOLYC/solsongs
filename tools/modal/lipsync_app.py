"""SolSongs "Video bạn hát": cắt nhạc thành nhiều đoạn và ghép các clip với nhạc gốc (CPU, ffmpeg).

App riêng, không đụng `solsongs-slides` của video ảnh.
Deploy:  modal deploy tools/modal/lipsync_app.py
Secret:  dùng chung `solsongs-svc` (SVC_TOKEN); worker gửi `Authorization: Bearer <SVC_TOKEN>`.

  PUT    /job/{job}/file/{name}    body = bytes, tối đa 30 MB (song.mp3, c0.0, c0.1, c1.0…: clip chia phần)
  POST   /job/{job}/cut            {"points": [s, a, …, e]} -> a0.wav, a1.wav… (3-24 đoạn, mỗi đoạn dài tròn giây)
  GET    /job/{job}/file/{name}    lấy a0.wav…
  POST   /job/{job}/join           {"points": [...], "dur": độ dài bài} -> {"callId"}
  GET    /job/{job}/result?call=   202 running | 500 failed | 200 {"size", "height", "parts", "sync"}
                                   sync: mỗi clip một danh sách [ms lệch, độ khớp 0-1] | null (im lặng) theo từng 4 giây
  GET    /job/{job}/out/{i}        phần i (16 MB) của out.mp4
  DELETE /job/{job}
"""
from pathlib import Path

import modal

PART = 16 * 1024 * 1024
MAX_FILE = 30 * 1024 * 1024
FPS = 24  # model trả 24 hình/giây
VOL = '/vol'
# Logo góc trái: (file, bề ngang, x, y) tính theo khung 720p. Dịch vụ này dùng chung cho solsong.ai và v1:
# chỉ worker gửi `logo: 2` mới dùng logo mới, không gửi thì vẫn như cũ.
LOGOS = {1: ('/assets/solsong-logo.png', 230, 16, 12), 2: ('/assets/solsong-logo-2.png', 350, 4, 2)}

image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg')
    .pip_install('fastapi[standard]', 'numpy')
    # Logo góc trái: nét vẽ của video lyric (lyricVideo.ts) kèm dòng "Tạo bằng AI", nền trong suốt
    .add_local_file(Path(__file__).parent / 'solsong-logo.png', LOGOS[1][0])
    # Bản 2 vẽ bằng drawLogo trong src/shared/brandLogo.ts, to và viền đậm hơn
    .add_local_file(Path(__file__).parent / 'solsong-logo-2.png', LOGOS[2][0])
)
app = modal.App('solsongs-lipsync', image=image)
vol = modal.Volume.from_name('solsongs-lipsync', create_if_missing=True)


def _dir(job: str) -> str:
    import re
    if not re.fullmatch(r'[a-z0-9]{8,64}', job):
        raise ValueError('job không hợp lệ')
    return f'{VOL}/jobs/{job}'


def _run(args):
    import subprocess
    p = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *args], capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(p.stderr[-400:])


def cut_song(d, points):
    """Các đoạn liền nhau. Mỗi đoạn lấy thêm cho tròn giây (model chỉ nhận số giây nguyên), hết bài thì đệm im lặng."""
    import math
    secs = []
    for i in range(len(points) - 1):
        n = max(2, math.ceil(points[i + 1] - points[i] - 0.01))
        _run(['-i', f'{d}/song.mp3', '-af', f'atrim=start={points[i]:.3f},asetpts=PTS-STARTPTS,apad,atrim=duration={n}',
              '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', f'{d}/a{i}.wav'])
        secs.append(n)
    return secs


def out_size(path):
    """Khung hình ra theo clip đầu: clip 2K ra 1440p (hoặc 1080p nếu model trả nhỏ hơn), clip 720p/768p ra 720p."""
    import subprocess
    p = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', path], capture_output=True, text=True)
    w = int(p.stdout.strip().strip(',') or 0)
    return (2560, 1440) if w >= 2300 else (1920, 1080) if w >= 1800 else (1280, 720)


def join_clips(d, points, dur, logo=LOGOS[1]):
    """Cắt thẳng giữa các clip, tiếng chỉ lấy từ bài gốc. Số khung tính theo mốc gốc để không cộng dồn sai số."""
    import glob
    count = len(points) - 1
    s, e = points[0], points[-1]
    marks = [round((p - s) * FPS) for p in points]
    inputs, chains = [], []
    for i in range(count):
        with open(f'{d}/c{i}.mp4', 'wb') as out:
            for k in range(len(glob.glob(f'{d}/c{i}.[0-9]*'))):
                with open(f'{d}/c{i}.{k}', 'rb') as f:
                    out.write(f.read())
        inputs += ['-i', f'{d}/c{i}.mp4']
        if i == 0:
            w, h = out_size(f'{d}/c0.mp4')
        chains.append(f'[{i}:v]setpts=PTS-STARTPTS,fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase:flags=lanczos,crop={w}:{h},setsar=1,'
                      f'tpad=stop_mode=clone:stop_duration=2,trim=end_frame={marks[i + 1] - marks[i]},setpts=PTS-STARTPTS[v{i}]')
    n = marks[-1] / FPS
    af = [f'atrim=start={s:.3f}:duration={n:.3f}', 'asetpts=PTS-STARTPTS', 'apad', f'atrim=duration={n:.3f}']
    # Lấy giữa bài thì vào và ra êm; đoạn chạm đầu hoặc cuối bài giữ nguyên
    if s > 0.05:
        af.append('afade=t=in:d=0.3')
    if e < dur - 0.3:
        af.append(f'afade=t=out:st={n - 1.2:.3f}:d=1.2')
    k = h / 720
    logo_file, logo_w, logo_x, logo_y = logo
    mark = f'[{count + 1}:v]scale={round(logo_w * k)}:-1:flags=lanczos[logo]'
    # 2K chặn trên 10 Mb/s: 2 phút không quá ~150 MB, điện thoại còn tải nổi
    rate = ['-maxrate', '10M', '-bufsize', '20M'] if h == 1440 else []
    graph = ';'.join(chains) + f';{"".join(f"[v{i}]" for i in range(count))}concat=n={count}:v=1:a=0[film];{mark};[film][logo]overlay={round(logo_x * k)}:{round(logo_y * k)},format=yuv420p[v];[{count}:a]{",".join(af)}[a]'
    _run([*inputs, '-i', f'{d}/song.mp3', '-i', logo_file, '-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', *rate,
          # Không ghi -r thì concat để timebase 1/1000000, x264 tưởng triệu khung/giây và ghi level 6.2: iPhone có thể không phát
          '-r', str(FPS), '-profile:v', 'high', '-level:v', '5.1' if h == 1440 else '4.0',
          '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-metadata', 'comment=AI-generated video, Solsong', f'{d}/out.mp4'])
    return h


def measure_sync(d, points):
    """So tiếng model trả về trong từng clip với đúng đoạn bài gốc. Model có lúc tự hát lại, khi đó miệng khớp với tiếng khác."""
    import subprocess
    import numpy as np
    sr, win, reach = 8000, 4, 3

    def pcm(args):
        p = subprocess.run(['ffmpeg', '-v', 'error', *args, '-ac', '1', '-ar', str(sr), '-f', 's16le', '-'], capture_output=True)
        return np.frombuffer(p.stdout, dtype=np.int16).astype(np.float64)

    song = pcm(['-i', f'{d}/song.mp3'])
    out = []
    for i in range(len(points) - 1):
        x = pcm(['-i', f'{d}/c{i}.mp4', '-t', f'{points[i + 1] - points[i]:.3f}'])
        rows = []
        for t in range(0, len(x) // sr - win + 1, win):
            a = x[t * sr:(t + win) * sr]
            at = int(round((points[i] + t) * sr))
            lo = max(0, at - reach * sr)
            b = song[lo:at + (win + reach) * sr]
            if len(b) < len(a) or np.sqrt(np.mean(a ** 2)) < 60:
                rows.append(None)
                continue
            n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
            c = np.fft.irfft(np.fft.rfft(b, n) * np.conj(np.fft.rfft(a, n)), n)[:len(b) - len(a) + 1]
            e = np.concatenate([[0], np.cumsum(b ** 2)])
            r = c / (np.sqrt((e[len(a):] - e[:-len(a)]) * np.sum(a ** 2)) + 1e-9)
            k = int(np.argmax(r))
            rows.append([int(round((lo + k - at) * 1000 / sr)), round(float(r[k]), 2)])
        out.append(rows)
    return out


@app.function(cpu=8.0, memory=8192, timeout=1200, max_containers=4, volumes={VOL: vol})
def join(job: str, points: list, dur: float, logo: int = 1) -> dict:
    import os
    vol.reload()
    d = _dir(job)
    height = join_clips(d, points, dur, LOGOS.get(logo, LOGOS[1]))
    vol.commit()
    size = os.path.getsize(f'{d}/out.mp4')
    try:
        sync = measure_sync(d, points)
    except Exception as e:  # đo lỗi thì thôi, không bỏ video đã ghép
        print('measure_sync', e)
        sync = None
    return {'size': size, 'height': height, 'parts': (size + PART - 1) // PART, 'sync': sync}


@app.function(cpu=2.0, volumes={VOL: vol}, secrets=[modal.Secret.from_name('solsongs-svc')], max_containers=4,
              scaledown_window=300)  # máy nguội mất ~25 giây để bật, gần bằng hạn chạy nền của worker
@modal.asgi_app()
def api():
    import hmac
    import os
    import re
    import shutil
    import time
    from fastapi import Depends, FastAPI, Header, HTTPException, Request
    from fastapi.responses import JSONResponse, Response

    def check(authorization: str | None = Header(None)):
        if not authorization or not hmac.compare_digest(authorization.encode(), f"Bearer {os.environ['SVC_TOKEN']}".encode()):
            raise HTTPException(401, 'unauthorized')

    web = FastAPI(dependencies=[Depends(check)], docs_url=None, openapi_url=None)

    def job_dir(job):
        try:
            return _dir(job)
        except ValueError:
            raise HTTPException(400, 'job không hợp lệ')

    def points_of(body):
        p = body.get('points')
        if not isinstance(p, list) or not 4 <= len(p) <= 25 or not all(isinstance(x, (int, float)) for x in p) or p[0] < 0 or any(not 1 <= b - a <= 45 for a, b in zip(p, p[1:])):
            raise HTTPException(400, 'mốc cắt không hợp lệ')
        return [float(x) for x in p]

    def path_of(job, name):
        if not re.fullmatch(r'song\.mp3|a\d{1,2}\.wav|c\d{1,2}\.\d', name):
            raise HTTPException(400, 'tên file không hợp lệ')
        return f'{job_dir(job)}/{name}'

    @web.put('/job/{job}/file/{name}')
    async def put_file(job: str, name: str, request: Request):
        p = path_of(job, name)
        body = await request.body()
        if len(body) > MAX_FILE:
            raise HTTPException(413, 'file quá lớn')
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'wb') as f:
            f.write(body)
        vol.commit()
        return {'ok': True}

    @web.get('/job/{job}/file/{name}')
    def get_file(job: str, name: str):
        p = path_of(job, name)
        vol.reload()
        if not os.path.isfile(p):
            raise HTTPException(404, 'chưa có file')
        with open(p, 'rb') as f:
            return Response(f.read(), media_type='application/octet-stream')

    @web.post('/job/{job}/cut')
    def cut(job: str, body: dict):
        d, p = job_dir(job), points_of(body)
        vol.reload()
        # Dọn job bỏ dở quá 2 ngày
        for name in os.listdir(f'{VOL}/jobs'):
            old = f'{VOL}/jobs/{name}'
            if time.time() - os.path.getmtime(old) > 2 * 86400:
                shutil.rmtree(old, ignore_errors=True)
        secs = cut_song(d, p)
        vol.commit()
        return {'secs': secs}

    @web.post('/job/{job}/join')
    def start(job: str, body: dict):
        job_dir(job)
        return {'callId': join.spawn(job, points_of(body), float(body.get('dur') or 0), 2 if body.get('logo') == 2 else 1).object_id}

    @web.get('/job/{job}/result')
    def result(job: str, call: str):
        job_dir(job)
        try:
            return {'status': 'done', **modal.FunctionCall.from_id(call).get(timeout=0)}
        except TimeoutError:
            return JSONResponse({'status': 'running'}, status_code=202)
        except Exception as e:
            return JSONResponse({'status': 'failed', 'error': str(e)[:500]}, status_code=500)

    @web.get('/job/{job}/out/{i}')
    def part(job: str, i: int):
        p = f'{job_dir(job)}/out.mp4'
        vol.reload()
        if i < 0 or not os.path.isfile(p):
            raise HTTPException(404, 'chưa có file')
        with open(p, 'rb') as f:
            f.seek(i * PART)
            return Response(f.read(PART), media_type='application/octet-stream')

    @web.delete('/job/{job}')
    def remove(job: str):
        shutil.rmtree(job_dir(job), ignore_errors=True)
        vol.commit()
        return {'ok': True}

    return web
