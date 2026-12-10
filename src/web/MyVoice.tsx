// "Giong cua toi" o buoc 3 studio "Hat loi cua ban": markup theo ref/solsongs-v3.4-v3.html (#vMine, .rec, .consent, .profile),
// them khung luu y khi thu va ket qua tu kiem mau (mockups/giong-cua-toi.html).
import {useEffect, useRef, useState} from 'react';
import {noteName} from '../shared/studio';
import {analyzeVoice, drawPitch, drawWave, MAX_SEC, timbreOf, waveOf, type VoiceCheck, type VoiceProfile} from './voiceAnalyze';

/** Giong khach dang chon: tu ban thu moi (co blob) hoac tu don cu (chi co sample id). */
export type MineState = {
  lo: number;
  hi: number;
  gender: 'female' | 'male';
  type: string;
  profile?: VoiceProfile;
  blob?: Blob;
  sample?: string;
};

const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let actx: AudioContext | null = null;
const ac = () => (actx ??= new AudioContext());

export function MyVoicePanel({mine, consent, onMine, onConsent}: {
  mine: MineState | null;
  consent: boolean;
  onMine: (m: MineState | null) => void;
  onConsent: (v: boolean) => void;
}) {
  const waveRef = useRef<HTMLCanvasElement>(null);
  const pitchRef = useRef<HTMLCanvasElement>(null);
  const consentRef = useRef<HTMLLabelElement>(null);
  const rec = useRef<{mr: MediaRecorder; t0: number; raf: number; timer: number} | null>(null);
  const bufRef = useRef<AudioBuffer | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);
  const [isRec, setIsRec] = useState(false);
  const [secs, setSecs] = useState(mine?.profile?.dur ?? 0);
  const [msg, setMsg] = useState(mine && !mine.blob ? 'Đang dùng mẫu giọng đã thu lần trước.' : '');
  const [checks, setChecks] = useState<VoiceCheck[]>([]);
  const [canPlay, setCanPlay] = useState(false);

  useEffect(() => {
    if (waveRef.current) drawWave(waveRef.current);
    return () => {
      rec.current?.mr.state === 'recording' && rec.current.mr.stop();
      srcRef.current?.stop();
    };
  }, []);
  useEffect(() => {
    if (mine?.profile && pitchRef.current) drawPitch(pitchRef.current, mine.profile, noteName);
  }, [mine?.profile]);

  const nudge = () => {
    consentRef.current?.animate([{transform: 'translateX(0)'}, {transform: 'translateX(6px)'}, {transform: 'translateX(0)'}], {duration: 300, iterations: 2});
  };

  const use = async (blob: Blob, label: string) => {
    setMsg('Sol Songs đang nghe và phân tích giọng…');
    let buf: AudioBuffer;
    try {
      buf = await ac().decodeAudioData(await blob.arrayBuffer());
    } catch {
      setMsg('Không đọc được âm thanh, thử MP3, WAV hoặc M4A.');
      return;
    }
    bufRef.current = buf;
    setCanPlay(true);
    setSecs(buf.duration);
    if (waveRef.current) drawWave(waveRef.current, waveOf(buf));
    await new Promise(r => setTimeout(r, 30));
    const r = analyzeVoice(buf);
    setChecks(r.checks);
    if (r.error || !r.profile) {
      setMsg(r.error ?? 'Mẫu chưa đạt, bạn thu lại giúp nhé.');
      onMine(null);
      return;
    }
    const p = r.profile;
    setMsg(`Đã học giọng từ ${label} (${tsec(buf.duration)}).`);
    onMine({lo: p.lo, hi: p.hi, gender: p.gender, type: p.type, profile: p, blob});
  };

  const start = async () => {
    if (!consent) {
      setMsg('Hãy tick xác nhận đây là giọng của bạn trước khi thu.');
      nudge();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
    } catch (e) {
      setMsg(`Không mở được micro (${e instanceof Error ? e.name : 'lỗi'}). Hãy cho phép micro, hoặc tải bản thu có sẵn.`);
      return;
    }
    const a = ac();
    await a.resume();
    const src = a.createMediaStreamSource(stream);
    const an = a.createAnalyser();
    an.fftSize = 2048;
    src.connect(an);
    const td = new Float32Array(an.fftSize);
    const hist: number[] = [];
    const mr = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const r = rec.current;
      if (r) {
        cancelAnimationFrame(r.raf);
        clearInterval(r.timer);
      }
      rec.current = null;
      setIsRec(false);
      void use(new Blob(chunks, {type: mr.mimeType || 'audio/webm'}), 'bản thu vừa rồi');
    };
    const t0 = performance.now();
    const loop = () => {
      an.getFloatTimeDomainData(td);
      let r = 0;
      for (const v of td) r += v * v;
      hist.push(Math.min(1, Math.sqrt(r / td.length) * 6));
      if (hist.length > 90) hist.shift();
      if (waveRef.current) drawWave(waveRef.current, [...Array(90 - hist.length).fill(0.02), ...hist]);
      if (rec.current) rec.current.raf = requestAnimationFrame(loop);
    };
    rec.current = {
      mr, t0, raf: 0,
      timer: window.setInterval(() => {
        const s = (performance.now() - t0) / 1000;
        setSecs(s);
        if (s >= MAX_SEC && mr.state === 'recording') mr.stop();
      }, 250),
    };
    mr.start(250);
    setIsRec(true);
    setChecks([]);
    setMsg('Đang thu… bấm ■ để dừng.');
    loop();
  };

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!consent) {
      setMsg('Hãy tick xác nhận đây là giọng của bạn trước khi tải bản thu.');
      nudge();
      return;
    }
    void use(f, f.name);
  };

  const play = () => {
    if (!bufRef.current) return;
    srcRef.current?.stop();
    const s = ac().createBufferSource();
    s.buffer = bufRef.current;
    s.connect(ac().destination);
    s.start();
    srcRef.current = s;
  };

  const p = mine?.profile;
  return (
    <div id="vMine">
      <div className="rec">
        <div className="row" style={{gap: 16, flexWrap: 'nowrap'}}>
          <button className={isRec ? 'recbtn on' : 'recbtn'} type="button" aria-label={isRec ? 'Dừng thu' : 'Bắt đầu thu'} onClick={() => (rec.current ? rec.current.mr.stop() : void start())}>
            {isRec ? '■' : '●'}
          </button>
          <div className="timer">{tsec(secs)}</div>
          <div className="hint" style={{flex: 1}}>
            <b>Hát 20–30 giây</b> một đoạn tiếng Việt bạn thuộc, không bật nhạc. Hát tự nhiên như bình thường.
          </div>
        </div>
        <canvas ref={waveRef} width={900} height={120} aria-hidden="true" />
        <ul className="vtips">
          <li>Ngồi chỗ <b>yên tĩnh</b>, tắt quạt/điều hoà nếu được, tránh phòng tắm hay phòng trống vang.</li>
          <li>Cầm điện thoại cách miệng <b>khoảng một gang tay</b>, giữ nguyên khoảng cách.</li>
          <li>Tắt karaoke, hiệu ứng, autotune. Không dùng tai nghe Bluetooth làm micro.</li>
          <li>Chỉ một người hát. Thu xong nghe lại, có ồn hay rè thì thu lại.</li>
        </ul>
        {checks.length > 0 && (
          <div className="vchk">
            {checks.map(c => (
              <span key={c.label} className={c.ok ? undefined : 'bad'}>
                {c.ok ? '✓' : '✗'} {c.label}
              </span>
            ))}
          </div>
        )}
        <div className="row" style={{marginTop: 10}}>
          <label className="btn ghost sm" style={{position: 'relative'}}>
            ⤒ Tải bản thu có sẵn
            <input
              type="file"
              accept="audio/*"
              style={{position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer'}}
              onChange={e => {
                onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button className="btn ghost sm" type="button" disabled={!canPlay} onClick={play}>
            ▶ Nghe lại
          </button>
          <span className="note" style={{margin: 0}} aria-live="polite">{msg}</span>
        </div>
        <label className="consent" ref={consentRef}>
          <input type="checkbox" checked={consent} onChange={e => onConsent(e.target.checked)} />
          <span>
            Đây là <b>giọng của chính tôi</b>. Tôi đồng ý để Sol Songs dùng bản thu này tạo giọng mẫu riêng, chỉ dùng cho bài hát của tôi. Tôi có thể
            xoá giọng mẫu bất cứ lúc nào.
          </span>
        </label>
      </div>
      {mine && (
        <div className="profile">
          <p className="pk">HỒ SƠ GIỌNG CỦA BẠN</p>
          <h3>Giọng mẫu của bạn · {mine.type}</h3>
          <div className="pgrid">
            {(p
              ? [
                  ['Loại giọng', p.type], ['Quãng giọng', `${noteName(p.lo)} – ${noteName(p.hi)}`], ['Độ rộng', `${p.range} cung nửa`], ['Âm sắc', timbreOf(p.bright)],
                  ['Nốt trung tâm', noteName(p.med)], ['Độ chuẩn cao độ', `${p.acc}%`], ['Gần với', p.typeEn], ['Thời lượng', tsec(p.dur)],
                ]
              : [['Loại giọng', mine.type], ['Quãng giọng', `${noteName(mine.lo)} – ${noteName(mine.hi)}`]]
            ).map(([a, b]) => (
              <div key={a}>
                <small>{a}</small>
                <b>{b}</b>
              </div>
            ))}
          </div>
          {p && <canvas ref={pitchRef} width={900} height={200} aria-label="Đường cao độ giọng hát" />}
          <p className="note">
            Sol Songs cho ca sĩ AI <b>{mine.gender === 'male' ? 'giọng nam' : 'giọng nữ'}</b> hát ở tone hợp quãng giọng bạn ({noteName(mine.lo + 1)}–
            {noteName(mine.hi - 1)}), rồi chuyển sang giọng của bạn.
          </p>
        </div>
      )}
    </div>
  );
}
