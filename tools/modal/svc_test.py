"""Gọi thử endpoint Modal solsongs-svc: upload vocal / beat / mẫu giọng lên RunningHub (media upload) lấy URL https,
gửi /submit, hỏi /result tới khi xong, lưu mp3 và in thời gian.

Chạy:  python -X utf8 tools/modal/svc_test.py <base_url> <vocals> <beat> <ref> [out_dir]
Đọc RUNNINGHUB_API_KEY và SVC_TOKEN trong .dev.vars (không in ra).
"""
import base64, json, re, sys, time
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parents[2]
VARS = (ROOT / '.dev.vars').read_text(encoding='utf-8')


def var(name):
    m = re.search(rf'^\s*{name}\s*=\s*"?([^"\s]+)"?', VARS, re.M)
    if not m:
        sys.exit(f'{name} không có trong .dev.vars')
    return m.group(1)


def upload(path: Path) -> str:
    with open(path, 'rb') as f:
        r = requests.post('https://www.runninghub.ai/openapi/v2/media/upload/binary',
                          headers={'Authorization': f'Bearer {var("RUNNINGHUB_API_KEY")}'},
                          files={'file': (path.name, f, 'audio/mpeg')}, timeout=300).json()
    url = (r.get('data') or {}).get('download_url')
    if not url:
        sys.exit(f'upload lỗi: {json.dumps(r)[:300]}')
    return url


def main():
    base, vocals, beat, ref = sys.argv[1].rstrip('/'), *map(Path, sys.argv[2:5])
    out = Path(sys.argv[5] if len(sys.argv) > 5 else ROOT / 'out' / 'svc' / 'modal')
    out.mkdir(parents=True, exist_ok=True)
    h = {'Authorization': f'Bearer {var("SVC_TOKEN")}'}
    urls = {k: upload(p) for k, p in (('vocalsUrl', vocals), ('beatUrl', beat), ('refUrl', ref))}
    t0 = time.time()
    r = requests.post(f'{base}/submit', headers=h, json={**urls, 'steps': 30, 'mixer': 2}, timeout=60)
    r.raise_for_status()
    cid = r.json()['callId']
    print('callId', cid)
    while True:
        time.sleep(5)
        r = requests.get(f'{base}/result/{cid}', headers=h, timeout=120)
        if r.status_code == 202:
            continue
        d = r.json()
        break
    print('status', d['status'], 'wall', round(time.time() - t0, 1), 's', d.get('stats'), d.get('error', ''))
    if d['status'] == 'done':
        (out / 'mix.mp3').write_bytes(base64.b64decode(d['mix']))
        if d.get('vocals'):
            (out / 'vocals.mp3').write_bytes(base64.b64decode(d['vocals']))
        print('saved', out)


if __name__ == '__main__':
    main()
