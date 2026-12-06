// Doc 1 file trong zip tren mang bang HTTP Range, khong tai ca zip (zip tach giong ~100-160 MB, Worker chi co 128 MB RAM).
// Can server ho tro Range (COS cua RunningHub co: 206 + suffix range).

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function range(url: string, spec: string): Promise<Uint8Array<ArrayBuffer>> {
  const r = await fetch(url, {headers: {Range: `bytes=${spec}`}});
  if (r.status !== 206) throw new Error(`Server không hỗ trợ tải từng đoạn (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

type Entry = {name: string; method: number; compSize: number; size: number; offset: number};

function centralEntries(cd: Uint8Array): Entry[] {
  const out: Entry[] = [];
  let p = 0;
  while (p + 46 <= cd.length && u32(cd, p) === 0x02014b50) {
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const commentLen = u16(cd, p + 32);
    out.push({
      method: u16(cd, p + 10),
      compSize: u32(cd, p + 20),
      size: u32(cd, p + 24),
      offset: u32(cd, p + 42),
      name: new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen)),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Danh sach file trong zip (doc End of Central Directory o cuoi file). */
export async function zipEntries(url: string): Promise<Entry[]> {
  const tail = await range(url, '-65536');
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Không đọc được file zip');
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('Zip64 chưa hỗ trợ');
  // Central directory thuong nam ngay truoc EOCD, trong doan da tai
  const total = Number((await fetch(url, {method: 'HEAD'})).headers.get('content-length')) || 0;
  const tailStart = total ? total - tail.length : -1;
  const cd = tailStart >= 0 && cdOffset >= tailStart ? tail.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize) : await range(url, `${cdOffset}-${cdOffset + cdSize - 1}`);
  return centralEntries(cd);
}

/** Tai va giai nen 1 file trong zip. */
export async function zipRead(url: string, e: Entry): Promise<Uint8Array> {
  const head = await range(url, `${e.offset}-${e.offset + 29}`);
  if (u32(head, 0) !== 0x04034b50) throw new Error('Zip hỏng (local header)');
  const start = e.offset + 30 + u16(head, 26) + u16(head, 28);
  const data = await range(url, `${start}-${start + e.compSize - 1}`);
  if (e.method === 0) return data;
  if (e.method !== 8) throw new Error(`Zip nén kiểu ${e.method} chưa hỗ trợ`);
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  if (e.size && out.length !== e.size) throw new Error('Giải nén thiếu dữ liệu');
  return out;
}

/** Mo 1 file trong zip dang luong (khong giu ca file trong RAM). Tra luong da giai nen. */
export async function zipStream(url: string, e: Entry): Promise<ReadableStream<Uint8Array>> {
  const head = await range(url, `${e.offset}-${e.offset + 29}`);
  if (u32(head, 0) !== 0x04034b50) throw new Error('Zip hỏng (local header)');
  const start = e.offset + 30 + u16(head, 26) + u16(head, 28);
  const r = await fetch(url, {headers: {Range: `bytes=${start}-${start + e.compSize - 1}`}});
  if (r.status !== 206 || !r.body) throw new Error(`Server không hỗ trợ tải từng đoạn (${r.status})`);
  if (e.method === 0) return r.body;
  if (e.method !== 8) throw new Error(`Zip nén kiểu ${e.method} chưa hỗ trợ`);
  return r.body.pipeThrough(new DecompressionStream('deflate-raw'));
}
