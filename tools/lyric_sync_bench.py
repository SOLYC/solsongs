"""So cach do moc loi tren bai that: tach giong (RunningHub mureka-ai/stem-song) roi cho Whisper nghe.

Moi bai luu vao out/lyric-bench/<order>/ (chay lai thi dung lai file da co, khong ton tien lan 2):
  song.mp3, order.json, stems.zip, vocals.mp3
  oa_mix.json, oa_vocals.json        OpenAI whisper-1 (verbose_json, moc tung chu, loi bai lam prompt)
  cf_turbo_vocals.json, cf_v1_vocals.json   Cloudflare Workers AI whisper-large-v3-turbo / whisper
Sau do chay: node --experimental-strip-types tools/lyric_sync_compare.ts out/lyric-bench

python tools/lyric_sync_bench.py <base_url> <order_id> [<order_id> ...]
Key doc tu .dev.vars (RUNNINGHUB_API_KEY, OPENAI_API_KEY). Cloudflare dung token cua wrangler.
Khong in key ra man hinh.
"""
import base64
import io
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "out" / "lyric-bench"
RH = "https://www.runninghub.ai/openapi/v2"
CF_ACCOUNT = "ea28840f37798a375f2c269f7b3ba709"
PROMPT_MAX = 1000


def env_vars():
    vals = {}
    for line in (ROOT / ".dev.vars").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            vals[k.strip()] = v.strip().strip('"')
    return vals


def http(url, data=None, headers=None, method=None, timeout=600):
    h = {"User-Agent": "solsongs-lyric-bench/1.0", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def multipart(fields, files):
    boundary = "----lyricbench" + os.urandom(8).hex()
    out = io.BytesIO()
    for k, v in fields:
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, name, mime, data in files:
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {mime}\r\n\r\n'.encode())
        out.write(data)
        out.write(b"\r\n")
    out.write(f"--{boundary}--\r\n".encode())
    return out.getvalue(), f"multipart/form-data; boundary={boundary}"


def lyric_lines(order):
    return [line for s in order["lyrics"] for line in s["lines"]]


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


# ── Tach giong ───────────────────────────────────────────────────────────────
def stems(d: Path, rh_key: str):
    vocals = d / "vocals.mp3"
    if vocals.exists():
        return
    zpath = d / "stems.zip"
    if not zpath.exists():
        body, ctype = multipart([], [("file", "song.mp3", "audio/mpeg", (d / "song.mp3").read_bytes())])
        up = json.loads(http(f"{RH}/media/upload/binary", body, {"Authorization": f"Bearer {rh_key}", "Content-Type": ctype}))
        url = up["data"]["download_url"]
        sub = json.loads(http(f"{RH}/mureka-ai/stem-song", json.dumps({"url": url, "model": os.environ.get("STEM_MODEL", "audio-separation-1")}).encode(),
                              {"Authorization": f"Bearer {rh_key}", "Content-Type": "application/json"}))
        task = sub.get("taskId") or sub.get("task_id")
        if not task:
            raise RuntimeError(f"stem-song khong tra taskId: {str(sub)[:200]}")
        t0 = time.time()
        while True:
            time.sleep(8)
            q = json.loads(http(f"{RH}/query", json.dumps({"taskId": task}).encode(),
                                {"Authorization": f"Bearer {rh_key}", "Content-Type": "application/json"}))
            if q.get("status") == "SUCCESS":
                break
            if q.get("status") in ("FAILED", "CANCEL") or time.time() - t0 > 900:
                raise RuntimeError(f"stem-song loi: {q.get('errorMessage') or q.get('status')}")
        (d / "stem_task.json").write_text(json.dumps(q, ensure_ascii=False, indent=1), encoding="utf-8")
        zurl = next(r.get("url") or r.get("outputUrl") for r in q["results"] if (r.get("url") or r.get("outputUrl")))
        print(f"  stems {time.time() - t0:.0f}s, cost {q.get('usage', {}).get('thirdPartyConsumeMoney')}")
        zpath.write_bytes(http(zurl, timeout=900))
    with zipfile.ZipFile(zpath) as z:
        name = next(n for n in z.namelist() if Path(n).name.lower().startswith("vocal"))
        (d / "vocals.wav").write_bytes(z.read(name))
    # mono 16 kHz mp3: nho (< 10 MB) cho ca OpenAI lan Cloudflare
    ffmpeg("-i", str(d / "vocals.wav"), "-ac", "1", "-ar", "16000", "-b:a", "48k", str(vocals))
    (d / "vocals.wav").unlink()


# ── Whisper ──────────────────────────────────────────────────────────────────
def openai_words(audio: Path, out: Path, key: str, prompt: str):
    if out.exists():
        return
    fields = [("model", "whisper-1"), ("language", "vi"), ("response_format", "verbose_json"),
              ("timestamp_granularities[]", "word"), ("timestamp_granularities[]", "segment"), ("prompt", prompt[:PROMPT_MAX])]
    body, ctype = multipart(fields, [("file", audio.name, "audio/mpeg", audio.read_bytes())])
    t0 = time.time()
    res = json.loads(http("https://api.openai.com/v1/audio/transcriptions", body, {"Authorization": f"Bearer {key}", "Content-Type": ctype}))
    res["_elapsed"] = round(time.time() - t0, 1)
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


def cf_token():
    r = subprocess.run("npx wrangler auth token --json", shell=True, capture_output=True, text=True, cwd=ROOT)
    return json.loads(r.stdout)["token"]


def cf_run(model: str, payload: dict, token: str):
    url = f"https://api.cloudflare.com/client/v4/accounts/{CF_ACCOUNT}/ai/run/{model}"
    try:
        return json.loads(http(url, json.dumps(payload).encode(), {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}))
    except urllib.error.HTTPError as e:
        return {"success": False, "http": e.code, "body": e.read().decode("utf-8", "replace")[:600]}


def cloudflare_words(audio: Path, d: Path, token: str, prompt: str):
    data = audio.read_bytes()
    out = d / "cf_turbo_vocals.json"
    if not out.exists():
        t0 = time.time()
        res = cf_run("@cf/openai/whisper-large-v3-turbo", {
            "audio": base64.b64encode(data).decode(), "language": "vi", "vad_filter": True,
            "initial_prompt": prompt[:PROMPT_MAX], "condition_on_previous_text": False,
        }, token)
        res["_elapsed"] = round(time.time() - t0, 1)
        out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    out = d / "cf_v1_vocals.json"
    if not out.exists():
        t0 = time.time()
        res = cf_run("@cf/openai/whisper", {"audio": list(data)}, token)
        res["_elapsed"] = round(time.time() - t0, 1)
        out.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")


def main():
    base, ids = sys.argv[1].rstrip("/"), sys.argv[2:]
    keys = env_vars()
    token = cf_token()
    for oid in ids:
        d = OUT / oid
        d.mkdir(parents=True, exist_ok=True)
        print(oid)
        if not (d / "order.json").exists():
            (d / "order.json").write_bytes(http(f"{base}/api/orders/{oid}"))
        order = json.loads((d / "order.json").read_text(encoding="utf-8"))
        if not (d / "song.mp3").exists():
            (d / "song.mp3").write_bytes(http(base + order["takes"][0]["audioUrl"]))
        prompt = "\n".join(lyric_lines(order))
        try:
            openai_words(d / "song.mp3", d / "oa_mix.json", keys["OPENAI_API_KEY"], prompt)
        except Exception as e:  # noqa: BLE001
            print("  openai mix loi:", e)
        try:
            stems(d, keys["RUNNINGHUB_API_KEY"])
        except Exception as e:  # noqa: BLE001
            print("  stems loi:", e)
            continue
        try:
            openai_words(d / "vocals.mp3", d / "oa_vocals.json", keys["OPENAI_API_KEY"], prompt)
        except Exception as e:  # noqa: BLE001
            print("  openai vocals loi:", e)
        cloudflare_words(d / "vocals.mp3", d, token, prompt)
        print("  xong")


if __name__ == "__main__":
    main()
