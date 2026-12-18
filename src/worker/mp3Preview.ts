const BITRATES_MPEG1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_MPEG2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLE_RATES = [44100, 48000, 32000];

type Frame = {length: number; samples: number; sampleRate: number};

function frameAt(bytes: Uint8Array, offset: number): Frame | null {
  if (offset + 4 > bytes.length) return null;
  const h = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
  if ((h >>> 21) !== 0x7ff) return null;
  const version = (h >>> 19) & 3;
  const layer = (h >>> 17) & 3;
  const bitrateIndex = (h >>> 12) & 15;
  const sampleIndex = (h >>> 10) & 3;
  const padding = (h >>> 9) & 1;
  if (version === 1 || layer !== 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleIndex === 3) return null;
  const mpeg1 = version === 3;
  const sampleRate = SAMPLE_RATES[sampleIndex] / (version === 2 ? 2 : version === 0 ? 4 : 1);
  const bitrate = (mpeg1 ? BITRATES_MPEG1_L3 : BITRATES_MPEG2_L3)[bitrateIndex] * 1000;
  const length = Math.floor((mpeg1 ? 144 : 72) * bitrate / sampleRate) + padding;
  if (offset + length > bytes.length) return null;
  return {length, samples: mpeg1 ? 1152 : 576, sampleRate};
}

/** Where a preview starts, as a share of the song: Suno gives no chorus marker, 1/4 usually lands in or near it. */
export const PREVIEW_FROM = 0.25;

/**
 * Copy complete MP3 frames until the requested duration, producing an independently playable clip without transcoding.
 * `from` (0..1) starts the clip that far into the song, kept so the clip still fits before the end.
 */
export function mp3Preview(source: Uint8Array, seconds = 40, from = 0): Uint8Array {
  return cutPreview(source, seconds, from).bytes;
}

/** Same clip plus where it starts in the song and the song length (seconds), so lyrics can follow the clip. */
export function cutPreview(source: Uint8Array, seconds = 40, from = 0): {bytes: Uint8Array; start: number; total: number} {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 40) throw new Error('Preview duration must be between 0 and 40 seconds.');
  let offset = 0;
  if (source.length >= 10 && String.fromCharCode(...source.subarray(0, 3)) === 'ID3') {
    const size = ((source[6] & 0x7f) << 21) | ((source[7] & 0x7f) << 14) | ((source[8] & 0x7f) << 7) | (source[9] & 0x7f);
    offset = 10 + size + ((source[5] & 0x10) ? 10 : 0);
  }
  while (offset + 4 <= source.length && frameAt(source, offset) === null) offset++;
  let total = 0;
  for (let o = offset, f = frameAt(source, o); f; o += f.length, f = frameAt(source, o)) total += f.samples / f.sampleRate;
  let skipped = 0;
  if (from > 0) {
    const skip = Math.max(0, Math.min(total * from, total - seconds));
    for (let f = frameAt(source, offset); f && skipped + f.samples / f.sampleRate <= skip; f = frameAt(source, offset)) {
      skipped += f.samples / f.sampleRate;
      offset += f.length;
    }
  }
  const start = offset;
  let elapsed = 0;
  while (offset < source.length && elapsed < seconds) {
    const frame = frameAt(source, offset);
    if (!frame) break;
    if (offset + frame.length + 4 <= source.length && frameAt(source, offset + frame.length) === null) break;
    const frameSeconds = frame.samples / frame.sampleRate;
    if (elapsed + frameSeconds > seconds) break;
    offset += frame.length;
    elapsed += frameSeconds;
  }
  if (offset <= start || elapsed < seconds * 0.9) throw new Error('Could not extract a sufficiently long MP3 preview.');
  return {bytes: source.slice(start, offset), start: skipped, total};
}
