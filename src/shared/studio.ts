// Studio "Hat loi cua ban" (thiet ke ref/solsongs-v3.2.html): khach dan loi co san, chon phong cach, giong ca si mau va tone.
// Dung chung: UI hien lua chon, worker kiem tra va doi sang tags Suno (tags nam o worker, khong o day).

export type StudioMode = 'major' | 'minor';

/** Lua chon cua khach, luu trong Answers.studio. */
export type Studio = {
  style: string;
  mood: string;
  bpm: number;
  inst: string;
  voice: string;
  /** Pitch class 0–11 (C..B) cua tone da chot (tu chon hoac khach chon). */
  key: number;
  mode: StudioMode;
  keyAuto: boolean;
  /** "Giong cua toi": Suno hat bang giong mau `voice` (chon theo quang giong khach), roi doi sang giong khach. */
  mine?: MyVoice;
};

/** Mau giong khach: id file trong KV (vsample/<id>) va quang giong do trong trinh duyet (MIDI). */
export type MyVoice = {sample: string; lo: number; hi: number; gender: 'female' | 'male'; type: string};

export const MY_VOICE_NAME = 'Giọng của bạn';

/** Giong cua khach duoi dang StudioVoice (chon tone theo quang giong khach). */
export const myStudioVoice = (m: Pick<MyVoice, 'lo' | 'hi' | 'gender' | 'type'>): StudioVoice => ({name: MY_VOICE_NAME, desc: m.type, lo: m.lo, hi: m.hi, gender: m.gender});

/** Giong ca si mau cung gioi, quang gan nhat: Suno hat bang giong nay truoc khi doi sang giong khach. */
export function presetFor(m: Pick<MyVoice, 'lo' | 'hi' | 'gender'>): string {
  const c = (m.lo + m.hi) / 2;
  let best = m.gender === 'male' ? 'nam_am' : 'nu_am';
  let bd = 99;
  for (const [k, v] of Object.entries(STUDIO_VOICES)) {
    if (v.gender !== m.gender) continue;
    const d = Math.abs((v.lo + v.hi) / 2 - c);
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

export const SAMPLE_ID = /^[a-z0-9]{20,40}$/;

/** [nhan, BPM goi y, giong goc goi y, nhac cu goi y] */
export const STUDIO_STYLES: Record<string, [string, number, StudioMode, string]> = {
  ballad: ['Ballad', 76, 'major', 'piano'],
  pop: ['Pop', 104, 'major', 'piano'],
  acoustic: ['Acoustic', 92, 'major', 'guitar'],
  bolero: ['Bolero', 70, 'minor', 'guitar'],
  rnb: ['R&B', 84, 'minor', 'synth'],
  rap: ['Rap / Hip-hop', 90, 'minor', 'synth'],
  lofi: ['Lo-fi chill', 78, 'major', 'piano'],
  edm: ['EDM', 124, 'minor', 'synth'],
  rock: ['Rock', 120, 'major', 'guitar'],
  danca: ['Dân ca đương đại', 80, 'minor', 'tranh'],
  jazz: ['Jazz', 96, 'major', 'piano'],
  kids: ['Thiếu nhi', 112, 'major', 'piano'],
};

export const STUDIO_MOODS: Record<string, string> = {
  cam_dong: 'Cảm động', vui_tuoi: 'Vui tươi', lang_man: 'Lãng mạn',
  hoai_niem: 'Hoài niệm', binh_yen: 'Bình yên', hao_hung: 'Hào hứng',
};

export const STUDIO_INSTS: Record<string, string> = {
  piano: 'Piano', guitar: 'Guitar mộc', strings: 'Đàn dây', synth: 'Synth', tranh: 'Đàn tranh', sao: 'Sáo trúc',
};

export type StudioVoice = {name: string; desc: string; lo: number; hi: number; gender: 'female' | 'male' | 'duet'};

export const STUDIO_VOICES: Record<string, StudioVoice> = {
  nu_trong: {name: 'Nữ trong trẻo', desc: 'Nữ cao · sáng, nhẹ nhàng', lo: 62, hi: 79, gender: 'female'},
  nu_am: {name: 'Nữ trầm ấm', desc: 'Nữ trầm · dày, truyền cảm', lo: 55, hi: 72, gender: 'female'},
  nam_am: {name: 'Nam ấm áp', desc: 'Nam trung · ấm, tròn tiếng', lo: 45, hi: 64, gender: 'male'},
  nam_cao: {name: 'Nam cao sáng', desc: 'Nam cao · trong, vang', lo: 50, hi: 69, gender: 'male'},
  nam_rock: {name: 'Nam khàn rock', desc: 'Nam trung · khàn, mạnh', lo: 47, hi: 67, gender: 'male'},
  duet: {name: 'Song ca nam nữ', desc: 'Hai giọng hát đối đáp, hoà ở điệp khúc', lo: 55, hi: 72, gender: 'duet'},
};

export const BPM_MIN = 56;
export const BPM_MAX = 140;

export const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SOL = ['Đô', 'Đô#', 'Rê', 'Rê#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

/** Ten not MIDI, vd 60 -> C4. */
export const noteName = (m: number) => NOTE[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1);
/** Vd "Rê trưởng (D)", "La thứ (Am)". */
export const keyName = (pc: number, mode: StudioMode) => `${SOL[pc]} ${mode === 'minor' ? 'thứ' : 'trưởng'} (${NOTE[pc]}${mode === 'minor' ? 'm' : ''})`;
export const keyShort = (pc: number, mode: StudioMode) => `${NOTE[pc]}${mode === 'minor' ? 'm' : ''}`;

/** Not chu am (MIDI) cua tone `pc` gan giua quang giong nhat. */
export function tonicFor(v: StudioVoice, pc: number): number {
  const center = (v.lo + v.hi) / 2 - 3;
  let best = pc;
  for (let m = 24; m < 96; m++) if (m % 12 === pc && Math.abs(m - center) < Math.abs(best - center)) best = m;
  return best;
}

/** Tone tu chon theo giong: trong cac tone de hat cua tung giong goc, lay tone co chu am gan giua quang giong nhat. */
export function autoKey(v: StudioVoice, mode: StudioMode): number {
  const t = Math.round((v.lo + v.hi) / 2 - 3);
  const pref = mode === 'major' ? [0, 7, 2, 9, 5, 4] : [9, 4, 2, 7, 0, 11];
  let best = pref[0];
  let bd = 99;
  for (const pc of pref) {
    const d = Math.abs(tonicFor(v, pc) - t);
    if (d < bd) {
      bd = d;
      best = pc;
    }
  }
  return best;
}

/** Kiem tra lua chon studio (worker goi truoc khi nhan don). */
export function studioError(s: Partial<Studio> | undefined): string | null {
  if (!s) return 'Thiếu lựa chọn phong cách.';
  if (!s.style || !(s.style in STUDIO_STYLES)) return 'Chọn thể loại.';
  if (!s.mood || !(s.mood in STUDIO_MOODS)) return 'Chọn cảm xúc.';
  if (!s.inst || !(s.inst in STUDIO_INSTS)) return 'Chọn nhạc cụ chính.';
  if (typeof s.bpm !== 'number' || s.bpm < BPM_MIN || s.bpm > BPM_MAX) return 'Tempo không hợp lệ.';
  if (!s.voice || !(s.voice in STUDIO_VOICES)) return 'Chọn giọng hát.';
  if (!Number.isInteger(s.key) || s.key! < 0 || s.key! > 11) return 'Chọn tone.';
  if (s.mode !== 'major' && s.mode !== 'minor') return 'Chọn giọng trưởng hoặc thứ.';
  if (s.mine !== undefined) {
    const m = s.mine;
    const ok =
      m && typeof m.sample === 'string' && SAMPLE_ID.test(m.sample) && (m.gender === 'female' || m.gender === 'male') &&
      Number.isFinite(m.lo) && Number.isFinite(m.hi) && m.lo >= 28 && m.hi <= 100 && m.lo < m.hi && typeof m.type === 'string' && m.type.length <= 40;
    if (!ok) return 'Mẫu giọng chưa hợp lệ, bạn thu lại giúp nhé.';
  }
  return null;
}
