// Goi tai ve (v1.8): giai ma file nhac roi ghi WAV 16-bit 44,1 kHz ngay tren trinh duyet, giong ban thiet ke.
// Nguon la file Suno tra ve (mp3), nen WAV khong them chi tiet so voi ban goc, chi la dinh dang khong nen de dung phan mem dung.

const RATE = 44100;

export async function toWav(url: string): Promise<Blob> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Không tải được file nhạc (${r.status})`);
  const raw = await r.arrayBuffer();
  const ctx = new OfflineAudioContext(2, RATE, RATE);
  const decoded = await ctx.decodeAudioData(raw);
  // Doi tan so mau ve 44,1 kHz neu can
  let buf = decoded;
  if (decoded.sampleRate !== RATE) {
    const off = new OfflineAudioContext(2, Math.ceil(decoded.duration * RATE), RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    buf = await off.startRendering();
  }
  return encode(buf);
}

function encode(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels);
  const n = buf.length;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  data.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, ch, true);
  data.setUint32(24, buf.sampleRate, true);
  data.setUint32(28, buf.sampleRate * ch * 2, true);
  data.setUint16(32, ch * 2, true);
  data.setUint16(34, 16, true);
  str(36, 'data');
  data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({length: ch}, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([data], {type: 'audio/wav'});
}

/** Tai 1 Blob ve may bang the <a download>. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.documentElement.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
