// Noi thay vi go: thu bang micro, gui /api/support/hear, tra chu ve o go cho khach xem lai. Ban thu khong duoc giu o dau ca.
import {useEffect, useRef, useState} from 'react';
import {hearSupport} from './supportApi';

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
/** Ngan hon chung nay la bam nham. */
const MIN_MS = 500;
type Take = {stream: MediaStream; mr: MediaRecorder; timer: number; drop: boolean};

const why = (e: unknown) => {
  const n = e instanceof Error ? e.name : '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'Micro đang bị chặn. Bạn cho phép micro trong cài đặt của trình duyệt, hoặc mở trang bằng Chrome hay Safari.';
  if (n === 'NotFoundError') return 'Không tìm thấy micro trên máy này. Bạn gõ giúp mình nhé.';
  return 'Chưa mở được micro. Bạn thử lại hoặc gõ giúp mình nhé.';
};

/** `onText`: chu nghe duoc. `who`: doi nguoi thi bo luot dang thu. */
export function useMic(maxSec: number, who: string | undefined, onText: (text: string) => void) {
  const [state, setState] = useState<'idle' | 'open' | 'rec' | 'hear'>('idle');
  const [secs, setSecs] = useState(0);
  const [msg, setMsg] = useState('');
  const take = useRef<Take | null>(null);
  /** Moi luot mot so; huy hay roi khung chat thi ket qua cua luot cu bi bo. */
  const run = useRef(0);
  const done = useRef(onText);
  done.current = onText;

  const cancel = () => {
    run.current++;
    const t = take.current;
    if (t) {
      t.drop = true;
      if (t.mr.state !== 'inactive') t.mr.stop();
      t.stream.getTracks().forEach(x => x.stop());
      clearInterval(t.timer);
      take.current = null;
    }
    setState('idle');
  };
  useEffect(() => cancel, [who]);

  const send = async (b: Blob, id: number) => {
    setState('hear');
    let text = '';
    let bad = '';
    try {
      text = (await hearSupport(b)).text;
      if (!text) bad = 'Mình chưa nghe thấy gì. Bạn nói gần micro hơn rồi thử lại nhé.';
    } catch (e) {
      bad = (e as {told?: boolean}).told ? (e as Error).message : 'Mất kết nối nên chưa nghe được. Bạn nói lại hoặc gõ giúp nhé.';
    }
    if (run.current !== id) return;
    setState('idle');
    setMsg(bad);
    if (text) done.current(text);
  };

  const start = async () => {
    if (state !== 'idle') return;
    setMsg('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMsg('Trình duyệt này chưa cho nói. Bạn mở trang bằng Chrome hoặc Safari, hoặc gõ giúp mình nhé.');
      return;
    }
    const id = ++run.current;
    setState('open');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}});
      if (run.current !== id) return stream.getTracks().forEach(x => x.stop());
      const mr = new MediaRecorder(stream, {mimeType: TYPES.find(t => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: 48_000});
      const parts: Blob[] = [];
      const t0 = performance.now();
      const t: Take = {stream, mr, drop: false, timer: window.setInterval(() => {
        const s = (performance.now() - t0) / 1000;
        setSecs(Math.floor(s));
        if (s >= maxSec && mr.state === 'recording') mr.stop();
      }, 250)};
      mr.ondataavailable = e => e.data.size && parts.push(e.data);
      // Ca khi may tu ngat micro (co cuoc goi den) cung chay vao day
      mr.onstop = () => {
        t.stream.getTracks().forEach(x => x.stop());
        clearInterval(t.timer);
        if (t.drop) return;
        take.current = null;
        if (performance.now() - t0 < MIN_MS) {
          setState('idle');
          setMsg('Bạn bấm micro, nói xong thì bấm ✓ nhé.');
          return;
        }
        void send(new Blob(parts, {type: mr.mimeType || 'audio/webm'}), id);
      };
      mr.start();
      take.current = t;
      setSecs(0);
      setState('rec');
    } catch (e) {
      stream?.getTracks().forEach(x => x.stop());
      if (run.current !== id) return;
      setState('idle');
      setMsg(why(e));
    }
  };
  const stop = () => take.current?.mr.state === 'recording' && take.current.mr.stop();
  return {state, secs, msg, clear: () => setMsg(''), start, stop, cancel};
}
