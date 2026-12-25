// Goi tai ve (v1.8): giai ma file nhac roi ghi WAV 16-bit 44,1 kHz ngay tren trinh duyet, giong ban thiet ke.
// Nguon la file Suno tra ve (mp3), nen WAV khong them chi tiet so voi ban goc, chi la dinh dang khong nen de dung phan mem dung.

// Metadata (mockups/tai-ve-metadata.html): file nguon la MP3 da gan tag ID3 (worker), WAV nhung nguyen khoi tag vao chunk "id3 "
// (Apple Music, Mp3tag, foobar, VLC doc duoc ca anh bia va loi) va them LIST/INFO cho phan mem chi doc INFO.
import {id3Length} from '../shared/id3';

const RATE = 44100;

/** Thong tin co ban cho chunk LIST/INFO. */
export type WavInfo = {title: string; artist: string; genre?: string; year?: string; comment?: string; copyright?: string};

export async function toWav(url: string, info?: WavInfo): Promise<Blob> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Không tải được file nhạc (${r.status})`);
  const raw = await r.arrayBuffer();
  const head = new Uint8Array(raw, 0, Math.min(raw.byteLength, 10));
  const tagLen = head.length === 10 ? id3Length(new Uint8Array(raw)) : 0;
  const id3 = tagLen ? new Uint8Array(raw.slice(0, tagLen)) : null;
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
  const extra: Uint8Array[] = [];
  if (info) extra.push(infoChunk(info));
  if (id3) extra.push(chunk('id3 ', id3));
  return encode(buf, extra);
}

/** Tai va giai ma file nhac ve 44,1 kHz. */
export async function decodeAudio(url: string): Promise<AudioBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Không tải được file nhạc (${r.status})`);
  return new OfflineAudioContext(2, RATE, RATE).decodeAudioData(await r.arrayBuffer());
}

/** Cat [start, start + secs) thanh WAV; qua het bai thi dem im lang cho du do dai. */
export function cutWav(buf: AudioBuffer, start: number, secs: number): Blob {
  const from = Math.round(start * buf.sampleRate);
  const out = new AudioBuffer({numberOfChannels: Math.min(2, buf.numberOfChannels), length: Math.round(secs * buf.sampleRate), sampleRate: buf.sampleRate});
  for (let c = 0; c < out.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).slice(from, from + out.length), c);
  return encode(out);
}

const enc = new TextEncoder();

/** 1 chunk RIFF: id, do dai, du lieu, them 1 byte 0 neu le. */
function chunk(id: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length + (body.length & 1));
  out.set(enc.encode(id), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}

/** LIST/INFO: chuoi UTF-8 ket thuc bang 0. */
function infoChunk(i: WavInfo): Uint8Array {
  const fields: [string, string | undefined][] = [
    ['INAM', i.title], ['IART', i.artist], ['IGNR', i.genre], ['ICRD', i.year], ['ICMT', i.comment], ['ICOP', i.copyright], ['ISFT', 'Solsong'],
  ];
  const subs = fields.filter(([, v]) => v).map(([id, v]) => chunk(id, enc.encode(`${v}\0`)));
  const body = new Uint8Array(4 + subs.reduce((n, s) => n + s.length, 0));
  body.set(enc.encode('INFO'), 0);
  let o = 4;
  for (const s of subs) {
    body.set(s, o);
    o += s.length;
  }
  return chunk('LIST', body);
}

function encode(buf: AudioBuffer, extra: Uint8Array[] = []): Blob {
  const ch = Math.min(2, buf.numberOfChannels);
  const n = buf.length;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  const extraLen = extra.reduce((s, e) => s + e.length, 0);
  str(0, 'RIFF');
  data.setUint32(4, 36 + n * ch * 2 + extraLen, true);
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
  // PCM 16-bit nen chunk data luon chan: cac chunk them dat ngay sau
  return new Blob([data, ...extra.map(e => e.slice().buffer)], {type: 'audio/wav'});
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
