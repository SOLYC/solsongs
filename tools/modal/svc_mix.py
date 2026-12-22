"""Trộn vocal đã đổi giọng ("Giọng của tôi") với beat. Chỉ cần numpy + scipy + ffmpeg nên chạy được cả trên máy lẫn Modal.

Chuỗi xử lý:
  1. Bám độ to từng câu theo vocal Suno gốc (Seed-VC làm câu to câu nhỏ).
  2. Bù dải cao: Seed-VC chỉ sáng bằng mẫu thu (mẫu 16 kHz thì mất hẳn trên 8 kHz), phần thiếu lấy từ vocal gốc.
  3. EQ (cắt ù, bớt đục, thêm sáng), nén nhẹ, giảm tiếng xì.
  4. Bè đôi hai bên + vang phòng stereo.
  5. Đặt vocal theo cân bằng của bản Suno nhưng lùi lại một chút, giữ beat stereo, đưa về -14 LUFS.

Chạy thử:  python tools/modal/svc_mix.py <vocal_da_doi> <vocal_goc> <beat> <out.mp3>
"""
import subprocess

import numpy as np
import scipy.ndimage as nd
import scipy.signal as ss

SR = 44100
TARGET_LUFS = -14.0
CEILING_DB = -1.5
# Vocal so với beat: cân bằng của Suno trừ đi VOCAL_BACK, giới hạn trong khoảng (LU)
VOCAL_BACK = 3.0
VOCAL_RANGE = (-2.5, 0.0)
REVERB_DB = -13.0
DOUBLE_DB = -15.0


def db(x):
    return 10 ** (x / 20)


def read(path: str, channels: int) -> np.ndarray:
    p = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ar', str(SR), '-ac', str(channels), '-'],
                       capture_output=True)
    if p.returncode:
        raise RuntimeError(f'ffmpeg: {p.stderr.decode(errors="replace")[-300:]}')
    return np.frombuffer(p.stdout, np.float32).reshape(-1, channels).astype(np.float64)


def write_mp3(path: str, x: np.ndarray):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-',
                        '-ar', '48000', '-b:a', '192k', path], input=x.astype(np.float32).tobytes(), capture_output=True)
    if p.returncode:
        raise RuntimeError(f'ffmpeg: {p.stderr.decode(errors="replace")[-300:]}')


def lufs(x: np.ndarray) -> float:
    """Độ to tích hợp BS.1770 (hệ số K-weighting cho 44,1 kHz)."""
    y = ss.lfilter([1.5308412300503478, -2.6509799951547297, 1.1690790799215869],
                   [1, -1.6636551132560204, 0.7125954280732254], x, axis=0)
    y = ss.lfilter([1, -2, 1], [1, -1.9891696736297957, 0.9891990357870394], y, axis=0)
    n, h = int(.4 * SR), int(.1 * SR)
    c = np.cumsum(np.vstack([np.zeros(y.shape[1]), y ** 2]), axis=0)
    i = np.arange(0, len(c) - n, h)
    p = ((c[i + n] - c[i]) / n).sum(axis=1)
    level = -0.691 + 10 * np.log10(p + 1e-12)
    if not (level > -70).any():
        return -70.0
    gate = -0.691 + 10 * np.log10(p[level > -70].mean()) - 10
    return float(-0.691 + 10 * np.log10(p[level > max(gate, -70)].mean()))


def biquad(x, kind, f, gain=0.0, q=0.7):
    """Bộ lọc RBJ: peak | high (shelf)."""
    a, w = 10 ** (gain / 40), 2 * np.pi * f / SR
    al, c = np.sin(w) / (2 * q), np.cos(w)
    if kind == 'peak':
        b, d = [1 + al * a, -2 * c, 1 - al * a], [1 + al / a, -2 * c, 1 - al / a]
    else:
        r = 2 * np.sqrt(a) * al
        b = [a * (a + 1 + (a - 1) * c + r), -2 * a * (a - 1 + (a + 1) * c), a * (a + 1 + (a - 1) * c - r)]
        d = [a + 1 - (a - 1) * c + r, 2 * (a - 1 - (a + 1) * c), a + 1 - (a - 1) * c - r]
    return ss.lfilter(b, d, x, axis=0)


def band(x, f, kind, order=4):
    return ss.sosfilt(ss.butter(order, f, kind, fs=SR, output='sos'), x, axis=0)


def rms(x, seconds):
    return np.sqrt(np.maximum(nd.uniform_filter1d(x ** 2, max(1, int(seconds * SR)), mode='constant'), 1e-12))


def follow(v, guide):
    """Kéo độ to từng câu về theo vocal gốc, tối đa ±5 dB; chỗ im thì giữ nguyên."""
    ev, eg = rms(v, .5), rms(guide, .5)
    sung = (eg > db(-38)) & (ev > db(-50))
    if not sung.any():
        return v
    d = 20 * np.log10(eg / ev)
    d = np.where(sung, np.clip(d - np.median(d[sung]), -5, 5), 0)
    return v * db(nd.uniform_filter1d(d, int(.3 * SR), mode='nearest'))


def bandwidth(v) -> float:
    """Tần số cao nhất còn tiếng: dải 1 kHz đầu tiên thấp hơn 5–7 kHz trên 18 dB."""
    f, p = ss.welch(v, SR, nperseg=4096)
    ref = p[(f >= 5000) & (f < 7000)].mean()
    for lo in range(6500, 14000, 500):
        if p[(f >= lo) & (f < lo + 1000)].mean() < ref * db(-18) ** 2:
            return float(lo)
    return 14000.0


def add_air(v, guide):
    """Phần trên băng thông của vocal đổi giọng lấy từ vocal gốc (hơi, phụ âm), cân theo dải 3–6 kHz của hai bên."""
    top = bandwidth(v)
    cut = min(top - 300, 11000)
    a, b = band(v, [3000, 6000], 'bandpass'), band(guide, [3000, 6000], 'bandpass')
    # vocal đổi giọng nhiều 3–6 kHz hơn bản gốc: không để nó kéo dải cao lên quá mức
    g = np.clip(np.sqrt((a ** 2).mean() / max((b ** 2).mean(), 1e-12)), db(-8), 1)
    return band(v, cut, 'lowpass') + band(guide, cut, 'highpass') * g, top


def compress(v, threshold, ratio, attack=.006, release=.14):
    hop = 64
    n = len(v) // hop + 1
    peak = np.abs(np.pad(v, (0, n * hop - len(v)))).reshape(n, hop).max(axis=1)
    want = np.maximum(20 * np.log10(peak + 1e-9) - threshold, 0) * (1 - 1 / ratio)
    ka, kr = np.exp(-hop / SR / attack), np.exp(-hop / SR / release)
    red, s = np.empty(n), 0.0
    for i, w in enumerate(want):
        k = ka if w > s else kr
        s = k * s + (1 - k) * w
        red[i] = s
    return v * db(-np.interp(np.arange(len(v)), np.arange(n) * hop + hop / 2, red))


def deess(v):
    """Giảm 5–9 kHz khi nó vọt lên so với cả giọng (tối đa 6 dB)."""
    s = band(v, [5000, 9000], 'bandpass', 2)
    ratio = 20 * np.log10(rms(s, .008) / rms(v, .05))
    sung = rms(v, .05) > db(-40)
    if not sung.any():
        return v
    over = np.clip(ratio - np.percentile(ratio[sung], 85), 0, 6)
    return v - s * (1 - db(-nd.uniform_filter1d(over, int(.004 * SR))))


def doubles(v):
    """Hai bản sao trễ 17 và 26 ms, cao độ dao động rất nhẹ, đặt lệch trái/phải."""
    t = np.arange(len(v), dtype=np.float64)
    src = band(band(v, 200, 'highpass', 2), 7000, 'lowpass', 2)
    out = np.zeros((len(v), 2))
    for ch, (delay, rate, phase) in enumerate(((.017, .31, 0), (.026, .23, 1.7))):
        lag = (delay + .0016 * np.sin(2 * np.pi * rate * t / SR + phase)) * SR
        out[:, ch] = np.interp(t - lag, t, src, left=0)
    return out


def reverb(v, seconds=1.5, predelay=.028):
    """Vang kiểu plate: đáp ứng xung là nhiễu tắt dần, hai kênh khác nhau, dải cao tắt nhanh hơn."""
    rng = np.random.default_rng(7)  # cố định để cùng một bài luôn ra cùng một bản
    n = int(seconds * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal((n, 2))
    low = band(noise, 2500, 'lowpass', 2) * (10 ** (-3 * t / seconds))[:, None]
    high = band(noise, 2500, 'highpass', 2) * (10 ** (-3 * t / (seconds * .55)))[:, None]
    ir = (low + high) * np.minimum(t / .008, 1)[:, None]
    ir = band(band(ir, 280, 'highpass', 2), 9000, 'lowpass', 2)
    ir /= np.sqrt((ir ** 2).sum(axis=0))
    ir = np.vstack([np.zeros((int(predelay * SR), 2)), ir])
    return np.stack([ss.fftconvolve(v, ir[:, c])[:len(v)] for c in (0, 1)], axis=1)


def limit(x):
    """Chặn đỉnh có nhìn trước 5 ms."""
    top, w = db(CEILING_DB), int(.005 * SR)
    need = np.minimum(1, top / np.maximum(np.abs(x).max(axis=1), 1e-9))
    g = nd.uniform_filter1d(nd.minimum_filter1d(need, 2 * w + 1), w)
    return x * g[:, None]


def mix(converted: str, guide: str, beat: str, out: str) -> dict:
    v, g, b = read(converted, 1)[:, 0], read(guide, 1)[:, 0], read(beat, 2)
    n = len(b)
    v, g = (np.pad(a[:n], (0, max(0, n - len(a)))) for a in (v, g))
    want = float(np.clip(lufs(read(guide, 2)) - lufs(b) - VOCAL_BACK, *VOCAL_RANGE))

    v = follow(band(v, 90, 'highpass'), g)
    v *= db(-20 - lufs(np.stack([v, v], axis=1)))
    g = g * db(-20 - lufs(np.stack([g, g], axis=1)))
    v, top = add_air(v, g)
    v = biquad(v, 'peak', 320, -2.5, 1.0)
    v = biquad(v, 'peak', 3200, 1.0, .9)
    v = biquad(v, 'high', 9000, 1.0)
    v = deess(compress(v, -16, 3))

    dry = np.stack([v, v], axis=1)
    wet = dry + doubles(v) * db(DOUBLE_DB) * np.sqrt(2) + reverb(v) * db(REVERB_DB) * np.sqrt(2)
    wet *= db(lufs(b) + want - lufs(wet))
    m = b + wet
    for _ in range(2):  # chặn đỉnh làm nhỏ đi một chút nên bù lần hai
        m = limit(m * db(TARGET_LUFS - lufs(m)))
    write_mp3(out, m)
    return {'bandwidthHz': round(top), 'vocalVsBeat': round(want, 1), 'lufs': round(lufs(m), 1)}


if __name__ == '__main__':
    import sys
    print(mix(*sys.argv[1:5]))
