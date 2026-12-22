"""SolSongs "Giọng của tôi": đổi giọng hát bản Suno sang giọng khách bằng Seed-VC, rồi trộn lại với beat.

Deploy:  modal deploy tools/modal/svc_app.py
Secret:  modal secret create solsongs-svc SVC_TOKEN=<chuỗi ngẫu nhiên>   (worker gửi `Authorization: Bearer <SVC_TOKEN>`)

API (web, FastAPI):
  POST /submit   JSON {zipUrl | (vocalsUrl + beatUrl), refUrl, semitone?=0, steps?=30, cfg?=0.7, returnVocals?=true,
                       mixer?=1}   mixer 2 = svc_mix.py (stereo, vang, bù dải cao); 1 = cách trộn cũ
                 -> {"callId": "..."}
  GET  /result/{callId}
                 -> 202 {"status": "running"}
                 -> 200 {"status": "done", "mix": <mp3 base64>, "vocals": <mp3 base64 | null>, "stats": {...}}
                 -> 500 {"status": "failed", "error": "..."}
Seed-VC: https://github.com/Plachtaa/seed-vc (commit 51383ef), checkpoint singing 44 kHz có F0.
"""
from pathlib import Path

import modal

SEEDVC_COMMIT = '51383ef'
APP_NAME = 'solsongs-svc'
GPU = 'L4'


def _warm_models():
    """Chạy lúc build image: tải mọi checkpoint vào image để cold start không phải tải từ HF."""
    import os, sys, types
    os.chdir('/seedvc')
    sys.path.insert(0, '/seedvc')
    import inference
    inference.load_models(types.SimpleNamespace(f0_condition=True, fp16=True, checkpoint=None, config=None))


image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg', 'git')
    .pip_install('torch==2.4.0', 'torchaudio==2.4.0', index_url='https://download.pytorch.org/whl/cu121')
    # requirements.txt = bản freeze của venv PoC chạy được (bỏ torch); pin hết để pip khỏi phải giải phụ thuộc
    .uv_pip_install(requirements=[str(Path(__file__).parent / 'requirements.txt')])
    .uv_pip_install('requests', 'fastapi[standard]')
    .run_commands(
        f'git clone https://github.com/Plachtaa/seed-vc /seedvc && cd /seedvc && git checkout {SEEDVC_COMMIT}',
    )
    .run_function(_warm_models, gpu=GPU)
    .add_local_file(str(Path(__file__).parent / 'svc_mix.py'), '/root/svc_mix.py')
)

app = modal.App(APP_NAME, image=image)

MAX_DOWNLOAD = 250 * 1024 * 1024


def _download(url: str, dest: str):
    import requests
    if not url.startswith('https://'):
        raise ValueError('chỉ nhận URL https')
    got = 0
    with requests.get(url, stream=True, timeout=120) as r:
        r.raise_for_status()
        with open(dest, 'wb') as f:
            for chunk in r.iter_content(1 << 20):
                got += len(chunk)
                if got > MAX_DOWNLOAD:
                    raise ValueError('file quá lớn')
                f.write(chunk)


def _ffmpeg(*args):
    import subprocess
    p = subprocess.run(['ffmpeg', '-v', 'error', '-y', *args], capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(f'ffmpeg: {p.stderr[-500:]}')


@app.cls(gpu=GPU, timeout=900, scaledown_window=120, max_containers=4,
         # Snapshot cả bộ nhớ GPU sau khi nạp model + chạy mồi: cold start khôi phục snapshot thay vì nạp lại ~90 s
         enable_memory_snapshot=True, experimental_options={'enable_gpu_snapshot': True})
class SVC:
    @modal.enter(snap=True)
    def load(self):
        import os, sys, types, time
        t0 = time.time()
        os.chdir('/seedvc')
        sys.path.insert(0, '/seedvc')
        import inference
        args = types.SimpleNamespace(f0_condition=True, fp16=True, checkpoint=None, config=None)
        models = inference.load_models(args)
        inference.load_models = lambda _a: models  # main() gọi lại load_models: trả bản đã nạp
        self.inference = inference
        # chạy mồi 1 lần với file mẫu của repo để nạp sẵn kernel CUDA vào snapshot
        inference.main(types.SimpleNamespace(
            source='examples/source/source_s1.wav', target='examples/reference/s1p1.wav', output='/tmp/warm',
            diffusion_steps=5, length_adjust=1.0, inference_cfg_rate=0.7, f0_condition=True, auto_f0_adjust=False,
            semi_tone_shift=0, checkpoint=None, config=None, fp16=True))
        print(f'loaded + warmed in {time.time() - t0:.1f}s (snapshot)')

    @modal.method()
    def convert(self, req: dict) -> dict:
        import os, sys, time, types, base64, tempfile, zipfile, glob
        t0 = time.time()
        work = tempfile.mkdtemp()
        vocals, beat, ref = f'{work}/vocals.wav', f'{work}/beat.wav', f'{work}/ref.wav'

        if req.get('zipUrl'):
            zp = f'{work}/stems.zip'
            _download(req['zipUrl'], zp)
            with zipfile.ZipFile(zp) as z:
                names = {os.path.basename(n): n for n in z.namelist()}
                v = names.get('vocals.wav') or names.get('vocal.wav')
                b = names.get('instrumental.wav')
                if not v or not b:
                    raise ValueError(f'zip thiếu vocals/instrumental: {sorted(names)}')
                with open(vocals, 'wb') as f:
                    f.write(z.read(v))
                with open(beat, 'wb') as f:
                    f.write(z.read(b))
            os.remove(zp)
        else:
            _download(req['vocalsUrl'], f'{work}/vocals.src')
            _download(req['beatUrl'], f'{work}/beat.src')
            _ffmpeg('-i', f'{work}/vocals.src', '-ac', '1', '-ar', '44100', vocals)
            _ffmpeg('-i', f'{work}/beat.src', '-ar', '44100', beat)
        _download(req['refUrl'], f'{work}/ref.src')
        # mẫu giọng từ trình duyệt có thể là webm/m4a: đổi sang wav mono, Seed-VC chỉ dùng 25 s đầu
        _ffmpeg('-i', f'{work}/ref.src', '-t', '25', '-ac', '1', '-ar', '44100', ref)
        t_in = time.time()

        steps = int(req.get('steps', 30))
        cfg = float(req.get('cfg', 0.7))
        args = types.SimpleNamespace(
            source=vocals, target=ref, output=f'{work}/out', diffusion_steps=steps, length_adjust=1.0,
            inference_cfg_rate=cfg, f0_condition=True, auto_f0_adjust=False,
            semi_tone_shift=int(req.get('semitone', 0)), checkpoint=None, config=None, fp16=True,
        )
        self.inference.main(args)
        conv = glob.glob(f'{work}/out/*.wav')[0]
        t_vc = time.time()

        mix = f'{work}/mix.mp3'
        info = {}
        if int(req.get('mixer', 1)) == 2:
            sys.path.insert(0, '/root')
            from svc_mix import mix as mix2
            info = mix2(conv, vocals, beat, mix)
        else:
            _ffmpeg('-i', conv, '-i', beat, '-filter_complex',
                    '[0:a]aresample=44100[v];[1:a]aresample=44100[b];[v][b]amix=inputs=2:normalize=0,loudnorm=I=-14:TP=-1[m]',
                    '-map', '[m]', '-b:a', '192k', mix)
        out = {'mix': base64.b64encode(open(mix, 'rb').read()).decode(), 'vocals': None}
        if req.get('returnVocals', True):
            vmp3 = f'{work}/vocals.mp3'
            _ffmpeg('-i', conv, '-b:a', '128k', vmp3)
            out['vocals'] = base64.b64encode(open(vmp3, 'rb').read()).decode()
        out['stats'] = {'downloadS': round(t_in - t0, 1), 'convertS': round(t_vc - t_in, 1),
                        'mixS': round(time.time() - t_vc, 1), 'totalS': round(time.time() - t0, 1), **info}
        return out


@app.function(image=modal.Image.debian_slim(python_version='3.11').pip_install('fastapi[standard]'),
              secrets=[modal.Secret.from_name('solsongs-svc')])
@modal.asgi_app()
def api():
    import os, hmac
    from fastapi import FastAPI, Header, HTTPException
    from fastapi.responses import JSONResponse

    web = FastAPI()

    def check(auth: str | None):
        want = f"Bearer {os.environ['SVC_TOKEN']}"
        if not auth or not hmac.compare_digest(auth, want):
            raise HTTPException(401, 'unauthorized')

    @web.post('/submit')
    def submit(req: dict, authorization: str | None = Header(None)):
        check(authorization)
        if not req.get('refUrl') or not (req.get('zipUrl') or (req.get('vocalsUrl') and req.get('beatUrl'))):
            raise HTTPException(400, 'cần refUrl và zipUrl hoặc vocalsUrl + beatUrl')
        call = modal.Cls.from_name(APP_NAME, 'SVC')().convert.spawn(req)
        return {'callId': call.object_id}

    @web.get('/result/{call_id}')
    def result(call_id: str, authorization: str | None = Header(None)):
        check(authorization)
        call = modal.FunctionCall.from_id(call_id)
        try:
            out = call.get(timeout=0)
        except TimeoutError:
            return JSONResponse({'status': 'running'}, status_code=202)
        except Exception as e:  # lỗi trong convert
            return JSONResponse({'status': 'failed', 'error': str(e)[:500]}, status_code=500)
        return {'status': 'done', **out}

    return web
