"""Ghep MV tu timeline.json (schema CAM) bang ffmpeg: cat thang, nhac tu t=0. Ban xem nhanh, khong co phu de.

Chay: python tools/assemble_timeline.py <base-url> <mv-id> [out.mp4]
Can ffmpeg. Khong goi AI, khong ton tien.
"""
import json
import pathlib
import subprocess
import sys
import tempfile
import urllib.request

BASE, MV = sys.argv[1], sys.argv[2]
OUT = pathlib.Path(sys.argv[3] if len(sys.argv) > 3 else f"out/mv_{MV}.mp4")
UA = {"User-Agent": "solsongs-assemble"}


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=300) as f:
        return f.read()


tl = json.loads(fetch(f"{BASE}/api/mv/{MV}/timeline"))
w, h, fps = tl["width"], tl["height"], tl["fps"]
tmp = pathlib.Path(tempfile.mkdtemp())
parts = []
for i, s in enumerate(tl["shots"]):
    src = tmp / f"src{i}{'.mp4' if s['kind'] == 'video' else '.jpg'}"
    src.write_bytes(fetch(s["source"]))
    part = tmp / f"part{i}.mp4"
    scale = f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},fps={fps},format=yuv420p"
    if s["kind"] == "video":
        # Clip ngan hon SQ thi giu khung cuoi cho du
        vf = f"{scale},tpad=stop_mode=clone:stop_duration=30"
        cmd = ["ffmpeg", "-v", "error", "-y", "-ss", str(s["in"]), "-i", str(src), "-t", str(s["duration"]), "-vf", vf, "-an"]
    else:
        cmd = ["ffmpeg", "-v", "error", "-y", "-loop", "1", "-i", str(src), "-t", str(s["duration"]), "-vf", scale]
    subprocess.run([*cmd, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", str(part)], check=True)
    parts.append(part)
    print(f"{s['sq_id']} {s['duration']:.2f}s {s['kind']}", flush=True)

lst = tmp / "list.txt"
lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
song = tmp / "song.mp3"
song.write_bytes(fetch(tl["music"]["source_url"]))
OUT.parent.mkdir(parents=True, exist_ok=True)
subprocess.run(
    ["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-i", str(song),
     "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", str(OUT)],
    check=True,
)
print(f"-> {OUT} ({tl['total_video_duration']}s, music {tl['music']['duration']}s)")
