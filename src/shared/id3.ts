// Tag ID3v2.3 cho file nhac tai ve (ten bai, nghe si, album, anh bia, loi...), nhu file ca nhac cua nghe si.
// Dung chung: worker gan vao MP3 goc (khong nen lai), trinh duyet nhung vao WAV (chunk "id3 ").
// Chu dung UTF-16 co BOM (encoding 1) de tieng Viet hien dung tren iPhone, Windows, app nghe nhac.

export type SongTags = {
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  year?: string;
  track?: string;
  comment?: string;
  copyright?: string;
  lyrics?: string;
  cover?: {mime: string; data: Uint8Array};
};

const latin1 = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0) & 0xff);

/** UTF-16LE co BOM, khong ket thuc. */
function utf16(s: string): Uint8Array {
  const out = new Uint8Array(2 + s.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 + i * 2] = c & 0xff;
    out[3 + i * 2] = c >> 8;
  }
  return out;
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

function frame(id: string, body: Uint8Array): Uint8Array {
  const head = new Uint8Array(10);
  head.set(latin1(id), 0);
  new DataView(head.buffer).setUint32(4, body.length);
  return concat([head, body]);
}

const ENC_UTF16 = Uint8Array.of(1);
const NUL16 = Uint8Array.of(0, 0);

const text = (id: string, v: string) => frame(id, concat([ENC_UTF16, utf16(v)]));
/** COMM / USLT: ngon ngu + mo ta rong + noi dung. */
const langText = (id: string, v: string) => frame(id, concat([ENC_UTF16, latin1('vie'), utf16(''), NUL16, utf16(v)]));

/** Khoi tag ID3v2.3 day du (header + frame). */
export function id3Tag(t: SongTags): Uint8Array {
  const frames: Uint8Array[] = [text('TIT2', t.title), text('TPE1', t.artist)];
  if (t.album) frames.push(text('TALB', t.album));
  if (t.artist) frames.push(text('TPE2', t.artist));
  if (t.genre) frames.push(text('TCON', t.genre));
  if (t.year) frames.push(text('TYER', t.year));
  if (t.track) frames.push(text('TRCK', t.track));
  if (t.copyright) frames.push(text('TCOP', t.copyright));
  if (t.comment) frames.push(langText('COMM', t.comment));
  if (t.lyrics) frames.push(langText('USLT', t.lyrics));
  if (t.cover) {
    // encoding 0, mime, loai anh 3 = bia truoc, mo ta rong
    frames.push(frame('APIC', concat([Uint8Array.of(0), latin1(t.cover.mime), Uint8Array.of(0, 3, 0), t.cover.data])));
  }
  const body = concat(frames);
  const head = new Uint8Array(10);
  head.set(latin1('ID3'), 0);
  head[3] = 3;
  const n = body.length;
  // Kich thuoc tag dang synchsafe (7 bit moi byte)
  head[6] = (n >> 21) & 0x7f;
  head[7] = (n >> 14) & 0x7f;
  head[8] = (n >> 7) & 0x7f;
  head[9] = n & 0x7f;
  return concat([head, body]);
}

/** Do dai khoi ID3v2 o dau file (0 neu khong co). */
export function id3Length(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
  const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
  const footer = b[5] & 0x10 ? 10 : 0;
  return Math.min(b.length, 10 + size + footer);
}

/** Bo tag cu (ID3v2 dau file, ID3v1 128 byte cuoi file). */
export function stripTags(b: Uint8Array): Uint8Array {
  let end = b.length;
  if (end >= 128 && b[end - 128] === 0x54 && b[end - 127] === 0x41 && b[end - 126] === 0x47) end -= 128;
  return b.subarray(id3Length(b), end);
}

/** MP3 voi tag moi (bo tag cu, giu nguyen du lieu nhac). */
export const tagMp3 = (mp3: Uint8Array, t: SongTags) => concat([id3Tag(t), stripTags(mp3)]);
