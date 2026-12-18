// Ghi file zip kieu "store" (khong nen) thanh luong: moi lan chi giu 1 file trong bo nho (Worker co 128 MB RAM).
// Dung cho ban sao du lieu ca nhan (privacy.ts). Ten file UTF-8 (bit 11).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export type ZipEntry = {name: string; data: Uint8Array | string};

/** Gio DOS cho header zip. */
function dosTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return {time, date};
}

/** Luong zip tu cac file sinh dan (ham sinh co the doc KV/D1 tung file). */
export function zipStream(entries: AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  const {time, date} = dosTime(new Date());
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  const it = entries[Symbol.asyncIterator]();
  let done = false;

  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (done) return;
      const next = await it.next();
      if (!next.done) {
        const name = enc.encode(next.value.name);
        const data = typeof next.value.data === 'string' ? enc.encode(next.value.data) : next.value.data;
        const crc = crc32(data);
        const local = new Uint8Array(30 + name.length);
        const v = new DataView(local.buffer);
        v.setUint32(0, 0x04034b50, true);
        v.setUint16(4, 20, true);
        v.setUint16(6, 0x0800, true);
        v.setUint16(8, 0, true);
        v.setUint16(10, time, true);
        v.setUint16(12, date, true);
        v.setUint32(14, crc, true);
        v.setUint32(18, data.length, true);
        v.setUint32(22, data.length, true);
        v.setUint16(26, name.length, true);
        local.set(name, 30);
        const cd = new Uint8Array(46 + name.length);
        const w = new DataView(cd.buffer);
        w.setUint32(0, 0x02014b50, true);
        w.setUint16(4, 20, true);
        w.setUint16(6, 20, true);
        w.setUint16(8, 0x0800, true);
        w.setUint16(12, time, true);
        w.setUint16(14, date, true);
        w.setUint32(16, crc, true);
        w.setUint32(20, data.length, true);
        w.setUint32(24, data.length, true);
        w.setUint16(28, name.length, true);
        w.setUint32(42, offset, true);
        cd.set(name, 46);
        central.push(cd);
        offset += local.length + data.length;
        count++;
        ctrl.enqueue(local);
        if (data.length) ctrl.enqueue(data);
        return;
      }
      done = true;
      let size = 0;
      for (const c of central) {
        ctrl.enqueue(c);
        size += c.length;
      }
      const end = new Uint8Array(22);
      const e = new DataView(end.buffer);
      e.setUint32(0, 0x06054b50, true);
      e.setUint16(8, count, true);
      e.setUint16(10, count, true);
      e.setUint32(12, size, true);
      e.setUint32(16, offset, true);
      ctrl.enqueue(end);
      ctrl.close();
    },
  });
}
