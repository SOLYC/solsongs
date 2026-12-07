// Xuat video dung tung khung (khong quay man hinh theo thoi gian that): ve canvas tai moc t = i/fps, ma hoa bang
// WebCodecs, dong goi MP4 co chi muc o dau file (fastStart) de phan mem tren may tua duoc.
// Truoc day ghi bang MediaRecorder theo requestAnimationFrame: tab bi che/chuyen nen thi hinh dung ma nhac van chay,
// va file khong co chi muc thoi luong nen khong keo duoc thanh tua.
// Thu vien mediabunny chi tai khi bam xuat (import dong).

export type ExportOpts = {
  canvas: HTMLCanvasElement;
  /** Nhac cua doan can xuat (da cat san). */
  audio: AudioBuffer;
  fps?: number;
  bitrate?: number;
  /** Ve khung tai giay `t`; `levels` giong AnalyserNode fftSize 64 (32 o, 0-255). */
  draw: (t: number, levels: Uint8Array) => void | Promise<void>;
  onProgress?: (sec: number, total: number) => void;
  /** Tra true thi huy giua chung. */
  cancelled?: () => boolean;
};

/** Trinh duyet co ma hoa duoc MP4 (H.264 + AAC) khong. Khong duoc thi dung cach cu (MediaRecorder). */
export async function canExportMp4(w: number, h: number, sampleRate: number, channels: number): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return false;
  try {
    const mb = await import('mediabunny');
    const [v, a] = await Promise.all([
      mb.canEncodeVideo('avc', {width: w, height: h, bitrate: 1.5e6}),
      mb.canEncodeAudio('aac', {numberOfChannels: channels, sampleRate, bitrate: 192e3}),
    ]);
    return v && a;
  } catch {
    return false;
  }
}

/** Cat doan [from, from + dur] cua AudioBuffer. */
export function sliceAudio(buf: AudioBuffer, from: number, dur: number): AudioBuffer {
  const sr = buf.sampleRate;
  const s0 = Math.max(0, Math.floor(from * sr));
  const len = Math.max(1, Math.min(buf.length - s0, Math.round(dur * sr)));
  const out = new AudioBuffer({length: len, numberOfChannels: buf.numberOfChannels, sampleRate: sr});
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(s0, s0 + len), c);
  return out;
}

// ── Muc am luong giong AnalyserNode (fftSize 64, smoothing 0.8, -100..-30 dB) ─────────────────────────────────
const N = 64;
const BLACKMAN = Float32Array.from({length: N}, (_, i) => 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / N) + 0.08 * Math.cos((4 * Math.PI * i) / N));

function levelMeter(audio: AudioBuffer) {
  const chans = Array.from({length: audio.numberOfChannels}, (_, c) => audio.getChannelData(c));
  const smooth = new Float32Array(N / 2);
  const out = new Uint8Array(N / 2);
  const win = new Float32Array(N);
  // AnalyserNode lam muot moi lan doc (~60 lan/giay); xuat 30 khung/giay nen lam muot manh hon mot chut
  const tau = 0.8 * 0.8;
  return (t: number) => {
    const end = Math.min(audio.length, Math.max(N, Math.round(t * audio.sampleRate)));
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (const ch of chans) s += ch[end - N + i] ?? 0;
      win[i] = (s / chans.length) * BLACKMAN[i];
    }
    for (let k = 0; k < N / 2; k++) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < N; i++) {
        const a = (2 * Math.PI * k * i) / N;
        re += win[i] * Math.cos(a);
        im -= win[i] * Math.sin(a);
      }
      const mag = Math.hypot(re, im) / N;
      smooth[k] = tau * smooth[k] + (1 - tau) * mag;
      const db = 20 * Math.log10(smooth[k] || 1e-12);
      out[k] = Math.max(0, Math.min(255, Math.round((255 * (db + 100)) / 70)));
    }
    return out;
  };
}

/** Xuat MP4. Tra ve null neu bi huy. */
export async function exportMp4(o: ExportOpts): Promise<Blob | null> {
  const mb = await import('mediabunny');
  const fps = o.fps ?? 30;
  const total = o.audio.duration;
  const output = new mb.Output({format: new mb.Mp4OutputFormat({fastStart: 'in-memory'}), target: new mb.BufferTarget()});
  // Hinh chu yeu dung yen (anh bia, chu): 1.5 Mbps du net, bai 3 phut khoang 35 MB
  const video = new mb.CanvasSource(o.canvas, {codec: 'avc', bitrate: o.bitrate ?? 1.5e6, bitrateMode: 'variable', keyFrameInterval: 2});
  const audio = new mb.AudioBufferSource({codec: 'aac', bitrate: 192e3});
  output.addVideoTrack(video, {frameRate: fps});
  output.addAudioTrack(audio);
  await output.start();
  try {
    await audio.add(o.audio);
    const level = levelMeter(o.audio);
    const frames = Math.ceil(total * fps);
    for (let i = 0; i < frames; i++) {
      if (o.cancelled?.()) {
        await output.cancel();
        return null;
      }
      const t = i / fps;
      await o.draw(t, level(t));
      await video.add(t, 1 / fps);
      if (i % fps === 0) {
        o.onProgress?.(t, total);
        // Nhuong luong chinh de giao dien cap nhat tien do
        await new Promise(r => setTimeout(r, 0));
      }
    }
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => undefined);
    throw e;
  }
  return new Blob([(output.target as InstanceType<typeof mb.BufferTarget>).buffer!], {type: 'video/mp4'});
}
