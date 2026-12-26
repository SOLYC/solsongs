// Doi WAV PCM 16-bit (vd 44.1 kHz stereo cua file tach giong) thanh WAV 16 kHz mono cho Whisper:
// nho hon ~5 lan (OpenAI gioi han 25 MB), Whisper cung chi nghe o 16 kHz.

const RATE = 16000;

/** Cat [a, b] giay tu WAV 16 kHz mono header 44 byte (nhu toWhisperWav tra ve). */
export function sliceWav(wav: Uint8Array, a: number, b: number): Uint8Array<ArrayBuffer> {
  const at = (t: number) => Math.min(wav.length, 44 + Math.max(0, Math.round(t * RATE)) * 2);
  const data = wav.subarray(at(a), at(b));
  const out = new Uint8Array(44 + data.length);
  out.set(wav.subarray(0, 44));
  out.set(data, 44);
  const dv = new DataView(out.buffer);
  dv.setUint32(4, 36 + data.length, true);
  dv.setUint32(40, data.length, true);
  return out;
}

export function toWhisperWav(src: Uint8Array): Uint8Array {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (dv.getUint32(0, false) !== 0x52494646 || dv.getUint32(8, false) !== 0x57415645) throw new Error('Không phải file WAV');
  let p = 12;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let dataOff = -1;
  let dataLen = 0;
  while (p + 8 <= src.length) {
    const id = dv.getUint32(p, false);
    const size = dv.getUint32(p + 4, true);
    if (id === 0x666d7420) {
      // 'fmt '
      if (dv.getUint16(p + 8, true) !== 1) throw new Error('WAV không phải PCM');
      channels = dv.getUint16(p + 10, true);
      rate = dv.getUint32(p + 12, true);
      bits = dv.getUint16(p + 22, true);
    } else if (id === 0x64617461) {
      // 'data'
      dataOff = p + 8;
      dataLen = Math.min(size, src.length - dataOff);
      break;
    }
    p += 8 + size + (size & 1);
  }
  if (dataOff < 0 || bits !== 16 || !channels || !rate) throw new Error('WAV không đọc được');

  const frames = Math.floor(dataLen / (2 * channels));
  // Tron ve mono
  const mono = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const base = dataOff + f * 2 * channels;
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += dv.getInt16(base + c * 2, true);
    mono[f] = sum / channels;
  }
  // Loc thong thap (windowed sinc, cat o ~7.2 kHz) roi noi suy tuyen tinh ve 16 kHz.
  // Ban trung binh don gian truoc day bi meo (aliasing): OpenAI can loi duoc 13-18/18 cau thay vi 18/18 nhu ffmpeg.
  const kernel = lowpass(Math.min(1, (0.45 * RATE) / rate * 2), 48);
  const half = (kernel.length - 1) / 2;
  const filt = (i: number) => {
    let acc = 0;
    for (let k = 0; k < kernel.length; k++) {
      const idx = i + k - half;
      if (idx >= 0 && idx < frames) acc += mono[idx] * kernel[k];
    }
    return acc;
  };
  const outLen = Math.floor((frames * RATE) / rate);
  const out = new Uint8Array(44 + outLen * 2);
  const o = new DataView(out.buffer);
  const step = rate / RATE;
  for (let j = 0; j < outLen; j++) {
    const t = j * step;
    const i = Math.floor(t);
    const fr = t - i;
    const v = fr ? filt(i) * (1 - fr) + filt(i + 1) * fr : filt(i);
    o.setInt16(44 + j * 2, Math.max(-32768, Math.min(32767, Math.round(v))), true);
  }
  const w = (off: number, s: string) => [...s].forEach((ch, i) => o.setUint8(off + i, ch.charCodeAt(0)));
  w(0, 'RIFF');
  o.setUint32(4, 36 + outLen * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  o.setUint32(16, 16, true);
  o.setUint16(20, 1, true);
  o.setUint16(22, 1, true);
  o.setUint32(24, RATE, true);
  o.setUint32(28, RATE * 2, true);
  o.setUint16(32, 2, true);
  o.setUint16(34, 16, true);
  w(36, 'data');
  o.setUint32(40, outLen * 2, true);
  return out;
}

/** Bo loc FIR thong thap: `cut` = tan so cat / (tan so lay mau / 2), `half` mau moi ben, cua so Blackman. */
function lowpass(cut: number, half: number): Float32Array {
  const n = 2 * half + 1;
  const h = new Float32Array(n);
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const x = k - half;
    const sinc = x === 0 ? cut : Math.sin(Math.PI * cut * x) / (Math.PI * x);
    const win = 0.42 - 0.5 * Math.cos((2 * Math.PI * k) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * k) / (n - 1));
    h[k] = sinc * win;
    sum += h[k];
  }
  for (let k = 0; k < n; k++) h[k] /= sum;
  return h;
}
