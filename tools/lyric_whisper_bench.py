"""Compare self-hosted Whisper large-v2 (Modal) with OpenAI whisper-1 on the same separated vocals.

Uses a throwaway Modal app; the deployed apps are not touched. Songs come from v1 (staging), read only, and stay in
memory: no audio is written to this machine. OpenAI is called from here, its key is never sent to Modal.
Spend guard: at most OPENAI_MAX_USD on OpenAI.

  PYTHONUTF8=1 modal run tools/lyric_whisper_bench.py --takes <order>/<take>,<order>/<take>,... --out <result.json>
"""
import base64
import json
import os
import re
import subprocess
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parent.parent
OPENAI_MAX_USD = 0.30
OPENAI_USD_PER_MIN = 0.006
PROMPT_MAX = 1000
SITE = '/usr/local/lib/python3.11/site-packages'


def _fetch():
    from demucs.pretrained import get_model
    from faster_whisper import download_model
    get_model('htdemucs')
    download_model('large-v2')


image = (
    modal.Image.debian_slim(python_version='3.11')
    .apt_install('ffmpeg')
    .pip_install('torch==2.4.0', 'torchaudio==2.4.0', index_url='https://download.pytorch.org/whl/cu121')
    .pip_install('demucs==4.0.1', 'numpy<2', 'faster-whisper==1.2.1', 'requests')
    .env({'LD_LIBRARY_PATH': f'{SITE}/torch/lib:{SITE}/nvidia/cublas/lib:{SITE}/nvidia/cudnn/lib'})
    .run_function(_fetch)
)
app = modal.App('solsongs-whisper-bench', image=image)


@app.cls(gpu='T4', timeout=900, max_containers=4, scaledown_window=30)
class Bench:
    @modal.enter()
    def load(self):
        import torch
        from demucs.pretrained import get_model
        from faster_whisper import WhisperModel
        t = time.time()
        self.demucs = get_model('htdemucs').eval()
        self.whisper = WhisperModel('large-v2', device='cuda', compute_type='float16')
        self.load_sec = time.time() - t
        torch.set_grad_enabled(False)

    @modal.method()
    def vocals(self, data: bytes) -> bytes:
        """Same steps as to_vocals in slides_app.py: 16 kHz mono WAV with a 44-byte header."""
        import io
        import tempfile
        import wave
        import numpy as np
        import torch
        from demucs.apply import apply_model

        def ff(*args):
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *args], stdin=subprocess.DEVNULL, check=True, timeout=90)
        with tempfile.TemporaryDirectory() as d:
            Path(f'{d}/in').write_bytes(data)
            ff('-i', f'{d}/in', '-map', '0:a:0', '-f', 'f32le', '-ar', '44100', '-ac', '2', f'{d}/song.f32')
            x = torch.from_numpy(np.fromfile(f'{d}/song.f32', np.float32).reshape(-1, 2).T.copy())
            mean, std = x.mean(), x.std() + 1e-8
            out = apply_model(self.demucs, ((x - mean) / std)[None], device='cuda', split=True, overlap=0.25)[0]
            voice = out[self.demucs.sources.index('vocals')] * std + mean
            voice.cpu().numpy().T.astype(np.float32).tofile(f'{d}/voice.f32')
            ff('-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', f'{d}/voice.f32', '-f', 's16le', '-ar', '16000', '-ac', '1', f'{d}/voice.pcm')
            pcm = Path(f'{d}/voice.pcm').read_bytes()
        torch.cuda.empty_cache()
        buf = io.BytesIO()
        with wave.open(buf, 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(pcm)
        return buf.getvalue()

    @modal.method()
    def listen(self, wav: bytes, hint: str, pieces: list | None, opts: dict) -> dict:
        import numpy as np
        pcm = np.frombuffer(wav[44:], np.int16).astype(np.float32) / 32768
        t = time.time()
        words = []
        for a, b in pieces or [[0, len(pcm) / 16000]]:
            segs, _ = self.whisper.transcribe(pcm[int(a * 16000):int(b * 16000)], language='vi', beam_size=5,
                                              initial_prompt=hint or None, word_timestamps=True, **opts)
            words += [{'word': w.word.strip(), 'start': float(w.start + a), 'end': float(w.end + a)} for s in segs for w in s.words]
        return {'words': words, 'sec': time.time() - t, 'load': self.load_sec}


# Variants of the self-hosted model. `lv2` keeps Whisper's defaults, closest to the OpenAI API.
VARIANTS = {'lv2': {}, 'lv2_nocond': {'condition_on_previous_text': False}}


def staging_ids():
    conf = (ROOT / 'wrangler.jsonc').read_text(encoding='utf-8')
    part = conf[conf.index('"staging"'):]
    return re.search(r'"binding":\s*"BLOBS",\s*"id":\s*"([0-9a-f]{32})"', part)[1]


def wrangler(*args) -> bytes:
    return subprocess.run(['npx', 'wrangler', *args], shell=os.name == 'nt', capture_output=True, check=True, cwd=ROOT, timeout=90).stdout


def load_song(ns: str, take: str) -> dict:
    order, no = take.split('/')
    if not re.fullmatch(r'[a-z0-9]{6,64}', order) or not re.fullmatch(r'[a-z0-9]{1,20}', no):
        raise ValueError(f'bad take: {take}')
    audio = wrangler('kv', 'key', 'get', f'audio/{take}', '--namespace-id', ns, '--remote')
    stored = json.loads(wrangler('kv', 'key', 'get', f'sync/{take}', '--namespace-id', ns, '--remote'))
    out = wrangler('d1', 'execute', 'songreel-staging', '--env', 'staging', '--remote', '--json', '--command',
                   f"select id, lyrics, takes, regens from orders where id='{order}'").decode()
    row = json.loads(out[out.index('[\n') if '[\n' in out else out.index('[{'):])[0]['results'][0]
    return {'take': take, 'no': no, 'audio': audio, 'row': row, 'stored': stored}


def openai_key() -> str:
    for d in (ROOT, *ROOT.parents):
        f = d / '.dev.vars'
        if f.exists():
            m = re.search(r'^OPENAI_API_KEY_SOLSONG_V1\s*=\s*"?([^"\r\n]+)', f.read_text(encoding='utf-8'), re.M)
            if m:
                return m[1].strip()
    raise RuntimeError('no OPENAI_API_KEY_SOLSONG_V1 in .dev.vars')


class OpenAI:
    def __init__(self):
        self.key, self.usd = openai_key(), 0.0

    def listen(self, wav: bytes, hint: str, pieces=None) -> dict:
        pcm = wav[44:]
        t = time.time()
        words = []
        for a, b in pieces or [[0, len(pcm) / 32000]]:
            cost = (b - a) / 60 * OPENAI_USD_PER_MIN
            if self.usd + cost > OPENAI_MAX_USD:
                raise RuntimeError('OpenAI spend guard reached')
            self.usd += cost
            part = pcm[int(a * 16000) * 2:int(b * 16000) * 2]
            head = wav[:4] + (36 + len(part)).to_bytes(4, 'little') + wav[8:40] + len(part).to_bytes(4, 'little')
            words += [{'word': w['word'], 'start': w['start'] + a, 'end': w['end'] + a} for w in self._call(head + part, hint)]
        return {'words': words, 'sec': time.time() - t}

    def _call(self, wav: bytes, hint: str) -> list:
        edge = '----bench' + os.urandom(8).hex()
        fields = [('model', 'whisper-1'), ('language', 'vi'), ('response_format', 'verbose_json'), ('timestamp_granularities[]', 'word'), ('prompt', hint)]
        body = b''.join(f'--{edge}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields)
        body += f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="song.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode() + wav + f'\r\n--{edge}--\r\n'.encode()
        req = urllib.request.Request('https://api.openai.com/v1/audio/transcriptions', data=body,
                                     headers={'Authorization': f'Bearer {self.key}', 'Content-Type': f'multipart/form-data; boundary={edge}'})
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.loads(r.read()).get('words') or []


def node(songs: list) -> list:
    """Align with the worker's own align.ts / voice.ts. Data goes through pipes, nothing is written."""
    data = [{'take': s['take'], 'no': s['no'], 'row': s['row'], 'stored': s['stored'].get('lines'), 'wav': base64.b64encode(s['wav']).decode() if 'wav' in s else None,
             'heard': s.get('heard', {})} for s in songs]
    r = subprocess.run(['node', str(ROOT / 'tools' / 'lyric_whisper_compare.mjs')], input=json.dumps(data).encode(), capture_output=True, cwd=ROOT, timeout=120)
    if r.returncode:
        raise RuntimeError(r.stderr.decode('utf-8', 'replace')[-1500:])
    return json.loads(r.stdout)


@app.local_entrypoint()
def main(takes: str, out: str):
    t0 = time.time()
    ns = staging_ids()
    with ThreadPoolExecutor(4) as ex:
        songs = list(ex.map(lambda t: load_song(ns, t), takes.split(',')))
    print(f'{time.time() - t0:.0f}s loaded {len(songs)} songs')
    bench, oa = Bench(), OpenAI()
    for s, info in zip(songs, node(songs)):
        s['hint'] = info['hint'][:PROMPT_MAX]
    for s, wav in zip(songs, bench.vocals.map([s['audio'] for s in songs])):
        s['wav'], s['heard'] = wav, {}
    print(f'{time.time() - t0:.0f}s vocals separated')

    jobs = [(s, v) for s in songs for v in VARIANTS]
    for (s, v), r in zip(jobs, bench.listen.starmap([(s['wav'], s['hint'], None, VARIANTS[v]) for s, v in jobs])):
        s['heard'][v] = r
    for s in songs:
        s['heard']['whisper1'] = oa.listen(s['wav'], s['hint'])
    print(f'{time.time() - t0:.0f}s first pass, OpenAI ${oa.usd:.3f}')

    # Same re-listen rule as lyricSync.ts: under 80% of the sung lines -> voiced pieces only
    weak = [(s, k, r['pieces']) for s, r in zip(songs, node(songs)) for k, m in r['methods'].items() if m['ratio'] < 0.8]
    redo = [x for x in weak if x[1] != 'whisper1']
    for (s, k, _), r in zip(redo, bench.listen.starmap([(s['wav'], s['hint'], p, VARIANTS[k]) for s, k, p in redo])):
        s['heard'][f'{k}+pieces'] = r
    for s, k, p in weak:
        if k == 'whisper1':
            s['heard']['whisper1+pieces'] = oa.listen(s['wav'], s['hint'], p)
    res = node(songs)
    Path(out).write_text(json.dumps({'openaiUsd': oa.usd, 'songs': res}, ensure_ascii=False), encoding='utf-8')
    for s, r in zip(songs, res):
        print(f"\n{r['take']}  {r['duration']:.0f}s  {r['lines']} lines   stored today: {s['stored'].get('note')}")
        for k, m in r['methods'].items():
            c = m.get('vs')
            print(f"  {k:20} {m['measured']:2}/{m['kept']:2}  {m['sec']:5.1f}s" + (f"  vs whisper1: line med {c['lineMed']:.2f} p90 {c['lineP90']:.2f} | word med {c['wordMed']:.2f} >0.3s {c['wordFar']:.0%} (n={c['words']})" if c else ''))
    print(f'\n{time.time() - t0:.0f}s total, OpenAI ${oa.usd:.3f}')
