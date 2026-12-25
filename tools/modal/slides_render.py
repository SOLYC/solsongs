"""Dựng video ảnh kỷ niệm (slideshow) từ ảnh + nhạc + phụ đề ASS.

Công thức chuyển cảnh chép từ src/shared/slideshow.ts (frameAt, zoomAt, coverOk, coverWindow, polaroidBox):
sửa một bên thì sửa cả bên kia để bản xem trước trên trình duyệt giống file MP4.

Chạy thử trên máy:  python tools/modal/slides_render.py <thư mục job> <out.mp4>
  Thư mục job có plan.json, các file ảnh, audio, subs.ass và thư mục fonts/ (Be Vietnam Pro, Lora).
"""
import json
import math
import os
import subprocess
import sys
import time

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

STYLE = {
    'gentle': {'fade': 0.8, 'zoom': 0.10},
    'lively': {'fade': 0.0, 'zoom': 0.18},
    'polaroid': {'fade': 0.6, 'zoom': 0.06},
}


def clamp(v, a, b):
    return max(a, min(b, v))


def frame_at(segs, t, style):
    fade = STYLE[style]['fade']
    i = next((k for k, s in enumerate(segs) if t < s['end']), len(segs) - 1)

    def prog(k):
        s = segs[k]
        return clamp((t - s['start']) / max(0.5, s['end'] - s['start'] + fade), 0, 1)

    cur = {'seg': i, 'alpha': 1.0, 'p': prog(i)}
    if fade > 0 and i > 0 and t - segs[i]['start'] < fade:
        return [{'seg': i - 1, 'alpha': 1.0, 'p': prog(i - 1)}, {**cur, 'alpha': clamp((t - segs[i]['start']) / fade, 0, 1)}]
    return [cur]


def zoom_at(seg, p, style):
    z = STYLE[style]['zoom']
    e = p * p * (3 - 2 * p) * 0.5 + p * 0.5
    return 1 + z * (e if seg % 2 == 0 else 1 - e)


def cover_ok(w, h, W, H):
    s = max(W / w, H / h)
    return (W / s) * (H / s) / (w * h) >= 0.62


def cover_window(ph, W, H, z, seg, p):
    s = max(W / ph['w'], H / ph['h']) * z
    ww, wh = W / s, H / s
    q = p if seg % 2 == 0 else 1 - p
    tx = ph['w'] / 2 + (ph['fx'] * ph['w'] - ph['w'] / 2) * (0.6 + 0.4 * q)
    ty = ph['h'] / 2 + (ph['fy'] * ph['h'] - ph['h'] / 2) * (0.6 + 0.4 * q)
    cx = clamp(tx, ww / 2, ph['w'] - ww / 2)
    cy = clamp(ty, wh / 2, ph['h'] - wh / 2)
    return cx - ww / 2, cy - wh / 2, ww, wh


def polaroid_box(ph, W, H, seg):
    portrait = H > W
    aspect = clamp(ph['w'] / ph['h'], 0.75, 1.33)
    max_w = W * (0.7 if portrait else 0.5)
    max_h = H * (0.5 if portrait else 0.68)
    pw = max_w
    phh = pw / aspect
    if phh > max_h:
        phh = max_h
        pw = phh * aspect
    pad = pw * 0.05
    bottom = pw * 0.16
    return {'cw': pw + pad * 2, 'ch': phh + pad + bottom, 'pw': pw, 'ph': phh, 'pad': pad,
            'angle': (-1 if seg % 2 == 0 else 1) * 2.5, 'cy': H * (0.45 if portrait else 0.47)}


class Slide:
    """Ảnh của 1 đoạn, chuẩn bị sẵn những gì không đổi theo từng khung hình."""

    def __init__(self, path, ph, W, H, style, seg):
        self.W, self.H, self.style, self.seg = W, H, style, seg
        img = Image.open(path).convert('RGB')
        # Kích thước trong plan là kích thước ảnh khách tải lên; dùng kích thước file thật cho chắc
        self.ph = {**ph, 'w': img.width, 'h': img.height}
        self.mode = 'polaroid' if style == 'polaroid' else ('cover' if cover_ok(img.width, img.height, W, H) else 'fit')
        if self.mode == 'cover':
            # Thu nhỏ trước để mỗi khung hình chỉ resize gần 1:1 (zoom tối đa 1.18)
            k = max(W / img.width, H / img.height) * 1.25
            self.k = min(1.0, k)
            self.img = img.resize((round(img.width * self.k), round(img.height * self.k)), Image.LANCZOS) if self.k < 1 else img
            return
        self.bg = self._blur_bg(img)
        if self.mode == 'fit':
            s = min(W / img.width, H / img.height) * 0.94
            self.fit = img.resize((max(1, round(img.width * s * 1.06)), max(1, round(img.height * s * 1.06))), Image.LANCZOS)
            self.fit_size = (img.width * s, img.height * s)
        else:
            self.card = self._card(img)

    def _blur_bg(self, img):
        W, H = self.W, self.H
        s = max(W / img.width, H / img.height)
        cw, ch = W / s, H / s
        x0, y0 = (img.width - cw) / 2, (img.height - ch) / 2
        small = img.resize((max(1, W // 10), max(1, H // 10)), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))
        small = small.filter(ImageFilter.GaussianBlur(3))
        return ImageEnhance.Brightness(small.resize((W, H), Image.BILINEAR)).enhance(0.55)

    def _card(self, img):
        b = polaroid_box(self.ph, self.W, self.H, self.seg)
        pw, phh, pad = round(b['pw']), round(b['ph']), round(b['pad'])
        cw, ch = round(b['cw']), round(b['ch'])
        x, y, ww, wh = cover_window({**self.ph, 'w': img.width, 'h': img.height}, pw, phh, 1.0, 0, 1.0)
        photo = img.resize((pw, phh), Image.LANCZOS, box=(x, y, x + ww, y + wh))
        m = 30  # lề cho bóng đổ và góc xoay
        card = Image.new('RGBA', (cw + m * 2, ch + m * 2), (0, 0, 0, 0))
        shadow = Image.new('RGBA', card.size, (0, 0, 0, 0))
        ImageDraw.Draw(shadow).rectangle([m + 4, m + 8, m + cw + 4, m + ch + 8], fill=(0, 0, 0, 120))
        card.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(10)))
        ImageDraw.Draw(card).rectangle([m, m, m + cw - 1, m + ch - 1], fill=(255, 255, 255, 255))
        card.paste(photo, (m + pad, m + pad))
        self.card_center = (self.W / 2, b['cy'])
        return card.rotate(b['angle'], resample=Image.BICUBIC, expand=True)

    def render(self, p, dy=0.0):
        W, H = self.W, self.H
        z = zoom_at(self.seg, p, self.style)
        if self.mode == 'cover':
            x, y, ww, wh = cover_window(self.ph, W, H, z, self.seg, p)
            k = self.k
            return self.img.resize((W, H), Image.BILINEAR, box=(x * k, y * k, (x + ww) * k, (y + wh) * k))
        frame = self.bg.copy()
        if self.mode == 'fit':
            zf = 1 + (z - 1) * 0.5
            fw, fh = self.fit_size[0] * zf, self.fit_size[1] * zf
            fg = self.fit.resize((max(1, round(fw)), max(1, round(fh))), Image.BILINEAR)
            frame.paste(fg, (round((W - fw) / 2), round((H - fh) / 2)))
            return frame
        card = self.card
        if abs(z - 1) > 1e-3:
            card = card.resize((max(1, round(card.width * z)), max(1, round(card.height * z))), Image.BILINEAR)
        cx, cy = self.card_center
        frame.paste(card, (round(cx - card.width / 2), round(cy + dy - card.height / 2)), card)
        return frame


def render(job_dir, out_path, fonts_dir='fonts', log=print):
    t0 = time.time()
    plan = json.load(open(os.path.join(job_dir, 'plan.json'), encoding='utf-8'))
    W, H, fps, dur, style = plan['W'], plan['H'], plan['fps'], plan['dur'], plan['style']
    segs = plan['segments']
    photos = plan['photos']
    n_frames = int(math.ceil(dur * fps))
    vf = []
    if plan.get('ass'):
        vf = ['-vf', f"subtitles={plan['ass']}:fontsdir={fonts_dir}"]
    cmd = ['ffmpeg', '-v', 'error', '-y',
           '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(fps), '-i', '-',
           '-i', plan['audio'],
           *vf,
           '-map', '0:v', '-map', '1:a',
           '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '3M', '-bufsize', '6M',
           '-pix_fmt', 'yuv420p', '-r', str(fps),
           '-c:a', 'aac', '-b:a', '192k', '-t', f'{dur:.3f}',
           '-movflags', '+faststart', os.path.abspath(out_path)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, cwd=job_dir, stderr=subprocess.PIPE)
    cache = {}
    try:
        for f in range(n_frames):
            t = f / fps
            layers = frame_at(segs, t, style)
            keep = {l['seg'] for l in layers}
            for k in list(cache):
                if k not in keep:
                    del cache[k]
            frame = None
            for l in layers:
                k = l['seg']
                if k not in cache:
                    ph = photos[segs[k]['photo']]
                    cache[k] = Slide(os.path.join(job_dir, ph['file']), ph, W, H, style, k)
                dy = (1 - l['alpha']) * H * 0.05 if style == 'polaroid' else 0.0
                img = cache[k].render(l['p'], dy)
                frame = img if frame is None or l['alpha'] >= 1 else Image.blend(frame, img, l['alpha'])
            proc.stdin.write(frame.tobytes())
        proc.stdin.close()
    except BrokenPipeError:
        pass
    err = proc.stderr.read().decode('utf-8', 'replace')
    if proc.wait():
        raise RuntimeError(f'ffmpeg: {err[-600:]}')
    stats = {'frames': n_frames, 'seconds': round(time.time() - t0, 1), 'size': os.path.getsize(out_path)}
    log(f'rendered {stats}')
    return stats


if __name__ == '__main__':
    render(sys.argv[1], sys.argv[2])
