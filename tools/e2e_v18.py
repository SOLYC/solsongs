"""Kiem tra luong v1.8 tren 1 don da xong (khong goi AI, khong ton tien): mo khoa, link chia se, moc loi,
mua goi tai ve, tao/sua album va doc album cong khai.

Chay: python tools/e2e_v18.py <base-url> <order-id> [anh-bia.jpg]
"""
import json
import pathlib
import subprocess
import sys
import tempfile
import urllib.request
import uuid

sys.stdout.reconfigure(encoding="utf-8")
BASE, OID = sys.argv[1], sys.argv[2]
COVER = pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else pathlib.Path(__file__).parent.parent / "public" / "mock" / "cover1.jpg"
env = dict(l.split("=", 1) for l in (pathlib.Path(__file__).parent.parent / ".dev.vars").read_text(encoding="utf-8").splitlines() if "=" in l)
PASS = env.get("POC_PASSCODE", "").strip().strip('"')
UA = {"User-Agent": "solsongs-e2e"}


def call(method, path, body=None, headers=None, ctype="application/json"):
    data = json.dumps(body).encode() if isinstance(body, (dict, list)) else body
    h = {**UA, **(headers or {})}
    if data is not None:
        h["Content-Type"] = ctype
    req = urllib.request.Request(BASE + path, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=300) as f:
            return f.status, json.loads(f.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}")


def form(album, cover):
    b = uuid.uuid4().hex
    parts = [f'--{b}\r\nContent-Disposition: form-data; name="album"\r\n\r\n{json.dumps(album, ensure_ascii=False)}\r\n'.encode()]
    if cover:
        parts.append(f'--{b}\r\nContent-Disposition: form-data; name="cover"; filename="cover.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'.encode() + cover + b"\r\n")
    parts.append(f"--{b}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={b}"


def check(name, ok, info=""):
    print(f"{'OK ' if ok else 'LOI'} {name}{' · ' + info if info else ''}", flush=True)
    if not ok:
        sys.exit(1)


s, o = call("GET", f"/api/orders/{OID}")
check("don da xong", s == 200 and o["status"] == "ready", o.get("title", ""))

s, r = call("POST", f"/api/orders/{OID}/unlock", {"chosen": 1, "download": False, "acoustic": False}, {"X-Passcode": "sai"})
check("mo khoa sai ma bi chan", s == 403)
s, o = call("POST", f"/api/orders/{OID}/unlock", {"chosen": 1, "download": False, "acoustic": False}, {"X-Passcode": PASS})
check("mo khoa", s == 200 and o["unlocked"] and o["chosen"] == 1 and o["shareCode"] and not o["dlPaid"], f"code {o.get('shareCode')}")
code = o["shareCode"]

s, sv = call("GET", f"/api/s/{code}")
check("trang nghe", s == 200 and sv["take"] == "1" and sv["audioUrl"].endswith(f"/{OID}/1") and sv["lyrics"], sv.get("title", ""))
s, _ = call("GET", "/api/s/khongcoma")
check("ma khong ton tai tra 404", s == 404)

# Do dai file nhac that cho moc loi
with urllib.request.urlopen(urllib.request.Request(BASE + sv["audioUrl"], headers=UA)) as f:
    audio = f.read()
with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as t:
    t.write(audio)
dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", t.name], capture_output=True, text=True).stdout)
s, tm = call("GET", f"/api/orders/{OID}/timing?take=1&dur={dur:.2f}")
lines = tm.get("lines", [])
check("moc loi", s == 200 and lines and lines[0]["words"] and lines[-1]["end"] <= dur + 0.01,
      f"{len(lines)} cau, bai {dur:.1f}s, {'do bang Whisper' if tm.get('measured') else 'uoc luong'}")
mono = all(a["start"] <= b["start"] for a, b in zip(lines, lines[1:]))
check("moc cau tang dan", mono)

s, o = call("POST", f"/api/orders/{OID}/download", None, {"X-Passcode": PASS})
check("mua goi tai ve", s == 200 and o["dlPaid"])

cover = COVER.read_bytes()
album = {"title": "Bình Yên Trong Tôi", "forName": "Mẹ Lan", "sub": "Sinh nhật", "theme": "dark", "orderIds": [OID, "khongtontai"]}
body, ct = form(album, cover)
s, a = call("POST", "/api/albums", body, {"X-Passcode": PASS}, ct)
check("tao album", s == 200 and a.get("code") and a.get("token"), f"code {a.get('code')}")
s, av = call("GET", f"/api/a/{a['code']}")
check("album cong khai", s == 200 and av["theme"] == "dark" and av["coverUrl"] and [t["orderId"] for t in av["tracks"]] == [OID],
      f"{len(av['tracks'])} bai (bo bai khong ton tai)")
with urllib.request.urlopen(urllib.request.Request(BASE + av["coverUrl"], headers=UA)) as f:
    check("anh bia", f.status == 200 and f.headers.get("Content-Type") == "image/jpeg" and len(f.read()) == len(cover))

body, ct = form({**album, "title": "Tên Mới", "theme": "light"}, None)
s, _ = call("PUT", f"/api/albums/{a['code']}", body, {"X-Album-Token": "sai"}, ct)
check("sua album sai token bi chan", s == 400)
s, _ = call("PUT", f"/api/albums/{a['code']}", body, {"X-Album-Token": a["token"]}, ct)
s2, av = call("GET", f"/api/a/{a['code']}")
check("sua album", s == 200 and av["title"] == "Tên Mới" and av["theme"] == "light" and av["coverUrl"], "giu anh bia cu")
print(f"\nTrang nghe: {BASE}/s/{code}\nAlbum: {BASE}/a/{a['code']}")
