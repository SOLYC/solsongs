// Pipeline tao bai: Brief -> Lyricist (+ Critic, toi da 2 vong sua) -> Music Director -> Producer (Suno) -> luu ket qua.
// Moi buoc nang (goi LLM, hoi Suno) chay trong advance(): duoc goi tu GET /api/orders/:id va tu cron.
import {
  DECADES, GENRES, INSTRUMENTS, MAX_REGENS, MOODS, OCC_TEXT_MAX, OCCASIONS, occLabel, PRON, TEMPOS, VOCAL_STYLE, WRITERS,
  type AcousticView, type RegenMode, type RegenView, type AgentKey, type Angle, type Answers, type LyricSection, type OrderView, type Take, type WriterKey,
} from '../shared/catalog';
import {cutPreview, PREVIEW_FROM} from './mp3Preview';
import {addressError, addressOf} from '../shared/address';
import {cleanAngle} from '../shared/compose';
import {checkAddress, isCouple, relationText, voiceOfSelf} from './address';
import {critique, type Critique} from './critic';
import {checkOwnLyrics, OWN_LONG_LINES, ownTitle, parseOwnLyrics} from '../shared/ownLyrics';
import {NOTE, STUDIO_STYLES, STUDIO_VOICES, studioError, type Studio} from '../shared/studio';
import {LYRICIST_SYSTEM, lyricistUser, NEW_VERSION_FEEDBACK} from './prompts';
import {songReadyEmail} from './email';
import {mailCoverUrl} from './mediaSig';
import {sendGmailSmtp} from './gmailSmtp';
import {askLlm, isTransientLlm} from './llm';
import {analyzeStory, directMusic, directorOff, tagLyrics, type DirectInput, type Direction, type StoryAnalysis} from './director';
import {logFail, logSpend, tracked} from './spend';
import {isBalanceError, costOf, isFailure, isSuccess, keepRaw, outputsOf, queryTask, submitSunoCustom} from './runninghub';
import {putSong, SongRetry, songsOf} from './song';
import {getVoiceJob, startVoiceJob, stepVoiceJob, svcConfigured} from './myVoice';

export type Env = {
  DB: D1Database;
  BLOBS: KVNamespace;
  ASSETS: Fetcher;
  RUNNINGHUB_API_KEY: string;
  /** Chay local: '1' thi tra ma dang nhap trong API thay vi gui email. Khong bao gio dat tren production. */
  DEV_LOGIN_CODES?: string;
  /** '0' thi khong bat dang nhap: tao bai van can email da xac minh. Mac dinh bat. */
  REQUIRE_LOGIN?: string;
  /** Cloudflare Turnstile: site key (var, gui cho trinh duyet) va secret (kiem token o may chu). */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  /** Whisper de do moc loi cho MV Pro. Khong co thi dung moc uoc luong. */
  OPENAI_API_KEY?: string;
  /** Gmail gui email "bai hat da xong" (App Password). Thieu thi don ghi email_status = 'unconfigured'. */
  SMTP_GMAIL_USER?: string;
  SMTP_GMAIL_APP_PASSWORD?: string;
  /** Hop thu nhan khieu nai (mac dinh hello@solyc.net). */
  CLAIMS_EMAIL?: string;
  /** 'off' thi tat Music Director (phan tich cau chuyen + dao dien am nhac), dung bang style cu. */
  MUSIC_DIRECTOR?: string;
  /** Workers AI (Whisper nghe giong tach de do moc loi). */
  AI?: Ai;
  /** Payment and Admin configuration. All payment routes fail closed unless explicitly enabled. */
  APP_ENV?: string;
  APP_BASE_URL?: string;
  PAYMENT_PROVIDER?: string;
  PAYMENT_ENABLED?: string;
  /** "true": tam dung ban, khong tao giao dich moi (IPN van nhan). */
  PAYMENT_PAUSED?: string;
  /** 'true': thanh toan gia lap, chi co tac dung khi APP_ENV=staging. */
  PAYMENT_MOCK_ENABLED?: string;
  VNPAY_ENV?: string;
  VNPAY_TMN_CODE?: string;
  VNPAY_HASH_SECRET?: string;
  VNPAY_PAYMENT_URL?: string;
  VNPAY_RETURN_URL?: string;
  VNPAY_IPN_URL?: string;
  /** Email duoc tra gia thu 5.000d (secret, cach nhau dau phay). Xoa secret nay khi thu xong. */
  PAYMENT_TEST_EMAILS?: string;
  /** API tra soat/hoan tien cua cong live, do VNPAY xac nhan. Thieu thi /admin khong tra soat, khong hoan qua cong. */
  VNPAY_QUERY_URL?: string;
  VNPAY_PAYMENT_EXPIRY_MINUTES?: string;
  PAYMENT_REFUND_ENABLED?: string;
  ADMIN_ENABLED?: string;
  ADMIN_AUTH_REQUIRED?: string;
  /** Khoa ma hoa TOTP cua nhan vien (/admin), it nhat 32 ky tu. Thieu thi API admin dong (503). */
  ADMIN_SECRET?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** 'true' va APP_ENV=staging: trang quan tri dang nhap gia lap (chon vai tro la vao). */
  ADMIN_LOGIN_MOCK?: string;
  CF_ACCESS_AUD?: string;
  ADMIN_ALLOWED_EMAILS?: string;
  ADMIN_FINANCE_EMAILS?: string;
  ADMIN_OPERATOR_EMAILS?: string;
  PUBLIC_APP_URL?: string;
  /** "Giong cua toi": endpoint doi giong Seed-VC tren Modal (tools/modal/svc_app.py) va token. Thieu thi bo qua buoc doi giong. */
  SVC_URL?: string;
  SVC_TOKEN?: string;
  /** Video anh ky niem: endpoint dung video tren Modal (tools/modal/slides_app.py), dung chung SVC_TOKEN. */
  SLIDES_URL?: string;
  /** "Video ban hat": cat nhac va ghep goc may tren Modal (tools/modal/lipsync_app.py), dung chung SVC_TOKEN. */
  LIPSYNC_URL?: string;
  /** "true" moi ban hai loai video (payment.ts). */
  VIDEO_ENABLED?: string;
  /** Ban dang chay (id, tag, luc tao) cho watchdog. */
  CF_VERSION?: WorkerVersionMetadata;
};

export type Brief = {
  name: string;
  you: string;
  me: string;
  /** Quan he viet ro cho AI. Don cu khong co. */
  relation?: string;
  occLabel: string;
  genreLabel: string;
  sender: string;
  dedication: string;
  memories: string[];
  /** Tinh cach nguoi nhan (chuong 5), tach rieng khoi ky niem theo CAM. Don cu khong co truong nay. */
  qualities?: string;
  /** Huong bai khach chon trong khung chat. */
  angle?: Angle;
  voice: 'male' | 'female' | 'duet';
  /** Music Director: phan tich cau chuyen truoc khi viet loi (analysisTried = da thu, ke ca khi loi). */
  analysis?: StoryAnalysis;
  analysisTried?: boolean;
  /** Music Director: style/exclude/phoi khi da ghep luc gui Suno; luot tao lai dung lai. */
  direction?: Direction;
};

/** 'voice': "Giong cua toi", dang doi giong 2 ban Suno sang giong khach (myVoice.ts). */
type Stage = 'lyrics' | 'producer' | 'voice' | 'ready' | 'failed';

type Row = {
  id: string;
  created_at: number;
  updated_at: number;
  stage: Stage;
  writer: WriterKey;
  answers: string;
  brief: string;
  round: number;
  lyrics: string | null;
  critic: string | null;
  feedback: string | null;
  title: string | null;
  tags: string | null;
  rh_task_id: string | null;
  submitted_at: number | null;
  takes: string | null;
  cost_usd: number;
  llm_tokens: number;
  error: string | null;
  busy_until: number | null;
  acoustic: string | null;
  unlocked_at: number | null;
  chosen: number | null;
  dl_paid: number;
  /** Karaoke: 0 chua mua, 1 da mua, 2 tang kem (bai mo khoa truoc khi karaoke thu phi, migration 0010). */
  karaoke_paid: number;
  share_code: string | null;
  owner_token: string;
  pick: string | null;
  /** pending → sending → sent | failed; 'skipped' cho don cu, 'unconfigured' khi thieu SMTP. */
  email_status: string;
  email_attempts: number;
  email_error: string | null;
  email_sent_at: number | null;
  email_next_attempt_at: number;
  email_busy_until: number | null;
  /** Tai khoan so huu (migration 0008). NULL: don cu chua gom. */
  owner_email: string | null;
  /** Don loi da duoc khach gui lai thanh don nay: an khoi tai khoan. */
  replaced_by?: string | null;
  regens: string | null;
  /** Bao cao vi pham (migration 0018): go khoi link chia se ('auto' du bao cao | 'team'), team xem va thay khong vi pham. */
  removed_at?: number | null;
  removed_by?: string | null;
  report_cleared_at?: number | null;
  /** Video anh ky niem: trang thai JSON (src/worker/slideshow.ts), migration 0017. */
  slideshow?: string | null;
  slides_busy?: number | null;
  /** "Video ban hat": trang thai JSON (src/worker/singVideo.ts), migration 0021. */
  sing_video?: string | null;
  sing_busy?: number | null;
  /** Luc bai xong lan dau (migration 0019). Don cu: NULL. */
  ready_at?: number | null;
  /** Nhan vien xu ly don (migration 0023): tang luot tao lai, chay lai buoc loi, huy. */
  bonus_regens?: number;
  reruns?: number;
  rerun_at?: number | null;
  cancelled_at?: number | null;
};

/** Trang thai ban acoustic luu trong cot orders.acoustic. */
type Acoustic = {status: AcousticView['status']; task: string; submittedAt: number; take?: Take; error?: string; /** Tien thu ban nay; don truoc 2026-12-25 khong ghi. */ cost?: number};

const MAX_ROUNDS = 3; // 1 lan viet + toi da 2 lan sua
const SUNO_TIMEOUT_MS = 15 * 60_000;
const SONG_RETRY_MS = 30_000;
/** Bai toi da 2 phut. Suno v6 lech toi da ~2,5 giay so voi `duration` (do 11 ban), nen xin it hon mot chut. */
const SONG_SECONDS = 117;

const isOwn = (a: Partial<Answers>) => a.lyricsMode === 'own';

/** Bai lam truoc 2026-12-25 co loi 24-34 cau (~3 phut): tao lai giu loi hoac thu acoustic thi khong ep 2 phut, Suno se cat loi. */
const OLD_SONG_SECONDS = 180;

/** Do dai gui Suno: 2 phut. Chi loi cu qua dai moi duoc dai hon. */
function songSeconds(a: Answers, sections: LyricSection[]) {
  const lines = sections.reduce((n, s) => n + s.lines.length, 0);
  if (lines <= (isOwn(a) ? OWN_LONG_LINES : 22)) return SONG_SECONDS;
  return isOwn(a) ? undefined : OLD_SONG_SECONDS;
}

// ── Brief ───────────────────────────────────────────────────────────────────
const BLOCK = [/\bgiết\b/, /khủng bố/, /ma túy/, /khiêu dâm/, /lừa đảo/, /lời bài hát của/, /cover bài/];

export function validateAnswers(a: Partial<Answers>): string | null {
  if (a.studio !== undefined) return validateStudio(a);
  if (!a.writer || !(a.writer in WRITERS)) return 'Chọn model viết lời.';
  if (!a.rel || !(a.rel in PRON)) return 'Chọn người nhận.';
  const addr = addressError(a);
  if (addr) return addr;
  if (!a.name || a.name.trim().length < 2 || a.name.trim().length > 40) return 'Tên người nhận 2–40 ký tự.';
  if (!a.occ || !(a.occ in OCCASIONS)) return 'Chọn dịp tặng.';
  if (a.occText !== undefined && (typeof a.occText !== 'string' || a.occText.length > OCC_TEXT_MAX)) return `Dịp tặng tối đa ${OCC_TEXT_MAX} ký tự.`;
  if (!a.genre || !(a.genre in GENRES)) return 'Chọn thể loại.';
  if (!a.voice || !['male', 'female', 'duet', 'auto'].includes(a.voice)) return 'Chọn giọng hát.';
  if (isOwn(a)) {
    const c = checkOwnLyrics(a.ownLyrics ?? '');
    if (c.error) return c.error;
    if (!a.ownRights) return 'Xác nhận bạn có quyền sử dụng lời bài hát này.';
    if ((a.ownTitle ?? '').length > 80) return 'Tên bài tối đa 80 ký tự.';
  } else {
    if (!a.memories || a.memories.trim().length < 20) return 'Kể ít nhất 20 ký tự kỷ niệm.';
    if (a.memories.length > 1500) return 'Kỷ niệm tối đa 1500 ký tự.';
    if (a.angle !== undefined) a.angle = cleanAngle(a.angle);
  }
  if (!a.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email.trim())) return 'Email không hợp lệ.';
  return null;
}

/** Don tu studio "Hat loi cua ban": chi co loi, ten bai, lua chon nhac va email (khong hoi nguoi nhan, dip). */
function validateStudio(a: Partial<Answers>): string | null {
  if (a.lyricsMode !== 'own') return 'Studio chỉ nhận lời có sẵn.';
  const e = studioError(a.studio);
  if (e) return e;
  if (!(a.ownTitle ?? '').trim()) return 'Đặt tên cho bài hát.';
  if ((a.ownTitle ?? '').length > 80) return 'Tên bài tối đa 80 ký tự.';
  const c = checkOwnLyrics(a.ownLyrics ?? '', STUDIO_MIN_LINES);
  if (c.error) return c.error;
  if (!a.ownRights) return 'Xác nhận bạn có quyền sử dụng lời bài hát này.';
  // v3.4: nghe thu khong can dang nhap, nen email co the trong
  if (a.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email.trim())) return 'Email không hợp lệ.';
  return null;
}

/** Studio v3.2 cho phep tu 4 cau. */
const STUDIO_MIN_LINES = 4;

export const isBlocked = (text: string) => BLOCK.some(r => r.test(text.toLowerCase()));

export function makeBrief(a: Answers): Brief {
  const memories = (a.memories ?? '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map(x => x.trim().replace(/\d{6,}/g, ''))
    .filter(x => x.length > 3);
  const qualities = a.qualities.trim();
  const own = isOwn(a) ? `${a.ownTitle ?? ''} ${a.ownLyrics ?? ''}` : '';
  const text = `${a.name} ${a.you ?? ''} ${a.me ?? ''} ${memories.join(' ')} ${qualities} ${a.dedication} ${occLabel(a)} ${a.angle?.title ?? ''} ${a.angle?.idea ?? ''} ${own}`;
  if (isBlocked(text)) throw new Error('Nội dung chưa phù hợp chính sách nội dung.');
  if (a.studio) {
    return {
      name: '', you: '', me: '', occLabel: '', genreLabel: STUDIO_STYLES[a.studio.style][0],
      sender: (a.sender ?? '').trim(), dedication: '', memories: [], qualities: '',
      voice: STUDIO_VOICES[a.studio.voice].gender,
    };
  }
  const [you, me] = addressOf(a);
  const voice =
    a.voice === 'auto' ? (voiceOfSelf(me) ?? (['vo', 'nguoi_yeu_nu', 'me', 'con_gai'].includes(a.rel) ? 'male' : 'female')) : a.voice;
  return {
    name: a.name.trim(),
    you,
    me,
    relation: relationText(a),
    occLabel: occLabel({...a, occText: a.occText?.replace(/\d{6,}/g, '')}),
    genreLabel: GENRES[a.genre][0],
    sender: a.sender.trim(),
    dedication: a.dedication.trim(),
    memories,
    qualities,
    ...(a.angle && !isOwn(a) && {angle: a.angle}),
    voice: voice as Brief['voice'],
  };
}

/** Cham loi: khung bai (critic) va xung ho dung cap khach chon. */
export function review(a: Answers, b: Brief, sections: LyricSection[]): Critique {
  const c = critique(sections, b.name);
  // Don cu dung cap mac dinh doan theo quan he: khong bat AI theo cap co the sai
  if (!a.you) return c;
  const wrong = checkAddress(sections, {
    you: b.you, me: b.me, name: b.name, couple: isCouple(a.rel), facts: [...b.memories, b.qualities, b.dedication].join(' '),
  });
  return {...c, issues: [...wrong, ...c.issues], score: Math.max(0, c.score - 10 * wrong.length)};
}

// ── Lyricist ────────────────────────────────────────────────────────────────
const KINDS = new Set(['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'outro']);

/** Lay object JSON dau tien. Neu model tra thua/thieu dau ngoac o cuoi thi cat dan cho toi khi parse duoc. */
export function parseLyricsJson(text: string): {title: string; sections: LyricSection[]} {
  const start = text.indexOf('{');
  if (start < 0) throw new Error('AI không trả JSON');
  let body = text.slice(start).replace(/```\s*$/, '');
  let obj: any = null;
  for (let i = 0; i < 6 && obj === null; i++) {
    try {
      obj = JSON.parse(body);
    } catch {
      const end = body.lastIndexOf('}', body.length - 2);
      if (end < 0) break;
      body = body.slice(0, end + 1);
    }
  }
  if (!obj || !Array.isArray(obj.sections)) throw new Error('JSON lời bài không hợp lệ');
  const sections: LyricSection[] = obj.sections
    .map((s: any) => ({
      name: String(s.name ?? ''),
      kind: (KINDS.has(String(s.kind)) ? String(s.kind) : 'verse') as LyricSection['kind'],
      lines: (Array.isArray(s.lines) ? s.lines : []).map((l: any) => String(l).replace(/[—–]/g, ',').trim()).filter(Boolean),
    }))
    .filter((s: LyricSection) => s.lines.length > 0);
  return {title: String(obj.title ?? '').slice(0, 80), sections};
}

// ── Music Director ──────────────────────────────────────────────────────────
const ACOUSTIC_STYLE = 'Vietnamese acoustic unplugged version, fingerstyle acoustic guitar, soft felt piano, intimate, no drums, Vietnamese vocals';

// Studio v3.2: phong cach, nhac cu, chat giong cua ca si mau -> Style cua Suno
const STUDIO_STYLE_TAGS: Record<string, string> = {
  ballad: 'Vietnamese pop ballad, emotional, slow build',
  pop: 'V-pop, modern Vietnamese pop, catchy chorus, clean drums',
  acoustic: 'Vietnamese acoustic pop, intimate, warm',
  bolero: 'Vietnamese bolero, slow rumba rhythm, nostalgic',
  rnb: 'Vietnamese R&B, smooth groove, warm bass',
  rap: 'Vietnamese melodic rap, boom bap beat, sung hook, clear flow',
  lofi: 'Vietnamese lofi pop, dusty keys, mellow beat, cozy',
  edm: 'Vietnamese EDM pop, festive drops, bright synths',
  rock: 'Vietnamese pop rock, driving electric guitars, live drums',
  danca: 'contemporary Vietnamese folk, modern pads',
  jazz: 'Vietnamese jazz pop, swing feel, brushed drums, upright bass',
  kids: "Vietnamese children's song, playful, claps, simple melody",
};
const STUDIO_MOOD_TAGS: Record<string, string> = {
  cam_dong: 'heartfelt, emotional', vui_tuoi: 'joyful, uplifting', lang_man: 'romantic, tender',
  hoai_niem: 'nostalgic, bittersweet', binh_yen: 'calm, peaceful', hao_hung: 'energetic, exciting',
};
const STUDIO_INST_TAGS: Record<string, string> = {
  piano: 'piano lead', guitar: 'acoustic guitar lead', strings: 'string section', synth: 'synth lead',
  tranh: 'dan tranh lead', sao: 'bamboo flute lead',
};
const STUDIO_VOICE_TAGS: Record<string, string> = {
  nu_trong: 'bright clear female vocals, high register',
  nu_am: 'warm deep female vocals, alto',
  nam_am: 'warm round male baritone vocals',
  nam_cao: 'bright clear male tenor vocals',
  nam_rock: 'raspy powerful male rock vocals',
  duet: 'male and female duet, harmonies in chorus',
};

function directStudio(s: Studio, isAcoustic: boolean) {
  const key = `key of ${NOTE[s.key]} ${s.mode}`;
  const parts = isAcoustic
    ? [ACOUSTIC_STYLE, STUDIO_MOOD_TAGS[s.mood], STUDIO_VOICE_TAGS[s.voice], key, `${s.bpm} BPM`]
    : [`${STUDIO_STYLE_TAGS[s.style]}, Vietnamese vocals`, STUDIO_MOOD_TAGS[s.mood], STUDIO_INST_TAGS[s.inst], STUDIO_VOICE_TAGS[s.voice], key, `${s.bpm} BPM`];
  const g = STUDIO_VOICES[s.voice].gender;
  return {tags: parts.join(', '), vocalGender: g === 'male' ? ('m' as const) : g === 'female' ? ('f' as const) : undefined};
}

function direct(a: Answers, voice: Brief['voice'], isAcoustic = false) {
  if (a.studio) return directStudio(a.studio, isAcoustic);
  const [, bpm, style] = GENRES[a.genre];
  const tempo = Math.round(bpm * TEMPOS[a.tempo][1]);
  // Ban acoustic: giu nhip va tam trang cua ban chinh, doi phoi khi sang guitar/piano moc
  const parts = isAcoustic
    ? [ACOUSTIC_STYLE, MOODS[a.mood][1], VOCAL_STYLE[voice], `${tempo} BPM`]
    : [style, MOODS[a.mood][1], DECADES[a.decade][1], VOCAL_STYLE[voice], INSTRUMENTS[a.inst][1], `${tempo} BPM`];
  return {
    tags: parts.filter(Boolean).join(', '),
    vocalGender: voice === 'male' ? ('m' as const) : voice === 'female' ? ('f' as const) : undefined,
  };
}

/**
 * Exclude Styles (negativeTags) theo skill cam-suno-custom-director: chi loai nhung gi trai voi lua chon cua khach,
 * khong noi vao Style. Song ca thi khong loai giong nao; Rap Viet thi khong loai rap.
 */
function excludeStyles(a: Answers, voice: Brief['voice'], isAcoustic = false) {
  const out = ['english lyrics'];
  if (voice === 'male') out.push('female vocals');
  if (voice === 'female') out.push('male vocals');
  const genre = a.studio?.style ?? a.genre;
  if (genre !== 'rap') out.push('rap', 'spoken word');
  if (isAcoustic || ['acoustic', 'lullaby', 'bolero', 'ballad', 'jazz', 'danca'].includes(genre)) out.push('edm', 'heavy drums', 'heavy bass');
  return out.join(', ');
}

/** Dau vao cho Music Director tu lua chon cua khach (bang hoi hoac studio) va loi da chot. */
export function directorInput(a: Answers, brief: Brief, sections: LyricSection[]): DirectInput {
  const base = {lyrics: sections, baseNegative: excludeStyles(a, brief.voice), emotion: brief.analysis?.emotion, message: brief.analysis?.message};
  if (a.studio) {
    const s = a.studio;
    const ref = STUDIO_STYLE_TAGS[s.style];
    const voice = STUDIO_VOICE_TAGS[s.voice];
    return {
      ...base, genre: STUDIO_STYLES[s.style][0], reference: ref, anchor: ref.split(',')[0], mood: STUDIO_MOOD_TAGS[s.mood],
      instrument: STUDIO_INST_TAGS[s.inst], voice, voiceTags: voice, bpmRange: [s.bpm, s.bpm], fixedBpm: s.bpm, key: `${NOTE[s.key]} ${s.mode}`,
    };
  }
  const [label, bpm, style] = GENRES[a.genre];
  const tempo = Math.round(bpm * TEMPOS[a.tempo][1]);
  return {
    ...base, genre: label, reference: style, anchor: style.split(',')[0], mood: MOODS[a.mood][1], era: DECADES[a.decade][1],
    instrument: INSTRUMENTS[a.inst][1] || undefined, voice: VOCAL_STYLE[brief.voice], voiceTags: VOCAL_STYLE[brief.voice],
    bpmRange: [Math.round(tempo * 0.92), Math.round(tempo * 1.08)], occasion: brief.occLabel,
  };
}

/**
 * Style, exclude va loi gui Suno cho ban chinh. Music Director lam (tru khi tat); AI loi thi dung bang style cu.
 * `direction` co gia tri thi luu vao brief de luot tao lai dung lai.
 */
async function musicFor(env: Env, a: Answers, brief: Brief, sections: LyricSection[]) {
  const d = direct(a, brief.voice);
  const r = directorOff(env) ? null : await directMusic(env, directorInput(a, brief, sections));
  if (!r) return {tags: d.tags, negative: excludeStyles(a, brief.voice), vocalGender: d.vocalGender, lyrics: tagLyrics(sections), direction: undefined, tokens: 0};
  return {tags: r.direction.tags, negative: r.direction.negative, vocalGender: d.vocalGender, lyrics: tagLyrics(sections, r.direction.arrangement), direction: r.direction, tokens: r.tokens};
}

/** Ten mien cua ban dang chay (solsong.ai hoac ban thu v1) cho link trong email, link tai, link chia se. */
export const appOrigin = (env: Pick<Env, 'PUBLIC_APP_URL' | 'APP_BASE_URL'>) =>
  (env.PUBLIC_APP_URL || env.APP_BASE_URL || 'https://solsong.ai').replace(/\/+$/, '');

/** Ghi brief (them phan tich / dao dien) ma khong nha khoa busy_until. */
const saveBrief = (env: Env, id: string, brief: Brief) =>
  env.DB.prepare('UPDATE orders SET brief = ? WHERE id = ?').bind(JSON.stringify(brief), id).run();


// ── State ───────────────────────────────────────────────────────────────────
export async function createOrder(env: Env, a: Answers, owner: string | null = null): Promise<{id: string; ownerToken: string}> {
  const brief = makeBrief(a);
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const ownerToken = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO orders (id, created_at, updated_at, stage, writer, answers, brief, round, cost_usd, llm_tokens, email_status, owner_email, owner_token)
     VALUES (?, ?, ?, 'lyrics', ?, ?, ?, 0, 0, 0, 'pending', ?, ?)`,
  )
    .bind(id, now, now, a.writer, JSON.stringify(a), JSON.stringify(brief), owner, ownerToken)
    .run();
  return {id, ownerToken};
}

/** Don con dung duoc. Don da xoa (khach xoa hoac admin xoa) coi nhu khong co: moi duong cua khach va pipeline deu qua day. */
export const getRow = (env: Env, id: string) => env.DB.prepare("SELECT * FROM orders WHERE id = ? AND stage != 'deleted'").bind(id).first<Row>();
/** Ke ca don da xoa: chi admin va thung rac dung. */
export const anyRow = (env: Env, id: string) => env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first<Row>();

/** Giu khoa de 2 request khong cung goi LLM/Suno cho mot don. */
async function lock(env: Env, id: string, ms: number) {
  const now = Date.now();
  const r = await env.DB.prepare(
    `UPDATE orders SET busy_until = ? WHERE id = ? AND stage IN ('lyrics','producer','voice') AND (busy_until IS NULL OR busy_until < ?)`,
  )
    .bind(now + ms, id, now)
    .run();
  return r.meta.changes === 1;
}

async function save(env: Env, id: string, f: Partial<Row>) {
  const keys = Object.keys(f);
  const sql = `UPDATE orders SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ?, busy_until = NULL WHERE id = ? AND cancelled_at IS NULL`;
  await env.DB.prepare(sql)
    .bind(...keys.map(k => (f as any)[k]), Date.now(), id)
    .run();
}

/** Chay buoc tiep theo cua don neu can. An toan khi goi nhieu lan. */
export async function advance(env: Env, id: string): Promise<void> {
  const row = await getRow(env, id);
  if (!row || (row.stage !== 'lyrics' && row.stage !== 'producer' && row.stage !== 'voice')) return;
  if (!(await lock(env, id, row.stage === 'lyrics' ? 300_000 : 90_000))) return;
  try {
    if (row.stage === 'lyrics') await stepLyrics(env, row);
    else if (row.stage === 'voice') await stepVoice(env, row);
    else await stepProducer(env, row);
  } catch (e) {
    await save(env, id, {stage: 'failed', error: e instanceof Error ? e.message : String(e)});
  }
}

/** Viet loi gap loi tam thoi: thu lai moi 30 giay, toi da 10 phut tu luc tao don. */
const LLM_WAIT_MS = 10 * 60_000;
const LLM_RETRY_MS = 30_000;

async function stepLyrics(env: Env, row: Row) {
  const a: Answers = JSON.parse(row.answers);
  const brief: Brief = JSON.parse(row.brief);
  const prev: LyricSection[] | undefined = row.lyrics ? JSON.parse(row.lyrics).sections : undefined;
  const round = row.round + 1;

  if (isOwn(a)) {
    // Loi khach dan: giu nguyen, chi chia doan. Khong qua AI viet loi va soat loi.
    const sections = parseOwnLyrics(a.ownLyrics ?? '');
    if (!sections.length) throw new Error('Không đọc được lời bài hát.');
    const title = ownTitle(a.ownTitle ?? '', sections) || `Bài hát cho ${brief.name}`;
    const m = await musicFor(env, a, brief, sections);
    const taskId = await tracked(env, 'song', submitSunoCustom(env.RUNNINGHUB_API_KEY, {
      title,
      lyrics: m.lyrics,
      tags: m.tags,
      negativeTags: m.negative,
      vocalGender: m.vocalGender,
      durationSec: songSeconds(a, sections),
    }));
    await save(env, row.id, {
      stage: 'producer', round, lyrics: JSON.stringify({title, sections}), critic: null, title, tags: m.tags,
      brief: JSON.stringify({...brief, direction: m.direction}), llm_tokens: row.llm_tokens + m.tokens,
      feedback: null, rh_task_id: taskId, submitted_at: Date.now(),
    });
    return;
  }

  let parsed: {title: string; sections: LyricSection[]};
  let tokens = row.llm_tokens;
  // Music Director buoc 1: phan tich cau chuyen mot lan, truoc luot viet dau. Loi thi viet nhu cu.
  if (!brief.analysisTried && !directorOff(env)) {
    const r = await analyzeStory(env, brief);
    brief.analysisTried = true;
    if (r) {
      brief.analysis = r.analysis;
      tokens += r.tokens;
    }
    await saveBrief(env, row.id, brief);
  }
  try {
    const out = await askLlm(env, 'write', {
      system: LYRICIST_SYSTEM,
      user: lyricistUser(brief, row.feedback ?? undefined, row.feedback ? prev : undefined),
    });
    tokens += out.usage.input + out.usage.output;
    parsed = parseLyricsJson(out.text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Dich vu AI tam loi (ca RunningHub lan du phong): khong tinh luot, cho 30 giay roi thu lai, toi da LLM_WAIT_MS tu luc tao don
    if (isTransientLlm(e)) {
      if (Date.now() - Math.max(row.created_at, row.rerun_at ?? 0) < LLM_WAIT_MS) {
        await env.DB.prepare('UPDATE orders SET busy_until = ?, updated_at = ? WHERE id = ?').bind(Date.now() + LLM_RETRY_MS, Date.now(), row.id).run();
        return;
      }
      throw new Error(`Viết lời thất bại: dịch vụ AI không phản hồi sau ${LLM_WAIT_MS / 60_000} phút (${msg})`);
    }
    if (round >= MAX_ROUNDS) throw new Error(`Viết lời thất bại sau ${round} lần: ${msg}`);
    await save(env, row.id, {round, feedback: msg, llm_tokens: tokens});
    return;
  }

  const c: Critique = review(a, brief, parsed.sections);
  const lyricsJson = JSON.stringify(parsed);
  const criticJson = JSON.stringify({score: c.score, issues: c.issues, notes: c.notes});
  if (c.issues.length && round < MAX_ROUNDS) {
    await save(env, row.id, {
      round, lyrics: lyricsJson, critic: criticJson, title: parsed.title, llm_tokens: tokens,
      feedback: [...c.issues, ...c.notes].join('; '),
    });
    return;
  }

  // Loi dat (hoac het luot sua): Music Director buoc 2 chon phong cach, phoi khi roi gui Suno
  const m = await musicFor(env, a, brief, parsed.sections);
  const title = parsed.title || `Bài hát cho ${brief.name}`;
  const taskId = await tracked(env, 'song', submitSunoCustom(env.RUNNINGHUB_API_KEY, {
    title,
    lyrics: m.lyrics,
    tags: m.tags,
    negativeTags: m.negative,
    vocalGender: m.vocalGender,
    durationSec: songSeconds(a, parsed.sections),
  }));
  await save(env, row.id, {
    stage: 'producer', round, lyrics: lyricsJson, critic: criticJson, title, tags: m.tags, llm_tokens: tokens + m.tokens,
    brief: JSON.stringify({...brief, direction: m.direction}),
    feedback: null, rh_task_id: taskId, submitted_at: Date.now(),
  });
}

/** Doi file nhac sang mp3 tam hong: hen 30 giay sau lam lai, toi da SUNO_TIMEOUT_MS tu luc gui Suno. Tra false khi khong nen cho nua. */
async function songLater(env: Env, id: string, e: unknown, submittedAt: number): Promise<boolean> {
  if (!(e instanceof SongRetry) || Date.now() - submittedAt > SUNO_TIMEOUT_MS) return false;
  await env.DB.prepare('UPDATE orders SET busy_until = ? WHERE id = ?').bind(Date.now() + SONG_RETRY_MS, id).run();
  return true;
}

async function stepProducer(env: Env, row: Row) {
  const res = await queryTask(env.RUNNINGHUB_API_KEY, row.rh_task_id!);
  await keepRaw(env.BLOBS, res);
  const took = Date.now() - (row.submitted_at ?? row.updated_at);
  const broken = isFailure(res.status) ? `Suno lỗi: ${res.errorMessage || res.errorCode || res.status}` : !isSuccess(res.status) && took > SUNO_TIMEOUT_MS ? 'Suno quá 15 phút chưa xong' : '';
  if (broken) {
    await logFail(env, 'runninghub', 'song', new Error(broken), took);
    throw new Error(broken);
  }
  if (!isSuccess(res.status)) {
    await env.DB.prepare('UPDATE orders SET busy_until = NULL WHERE id = ?').bind(row.id).run();
    return;
  }
  // Link RunningHub chi song 24h: tai ve KV ngay
  const audios = songsOf(res);
  const covers = outputsOf(res, 'image');
  if (!audios.length) throw new Error('Suno không trả file nhạc');
  let songs: Uint8Array[];
  try {
    songs = await Promise.all(audios.map((x, i) => putSong(env, `audio/${row.id}/${i}`, x.url)));
  } catch (e) {
    if (await songLater(env, row.id, e, row.submitted_at ?? row.updated_at)) return;
    throw e;
  }
  const takes: Take[] = [];
  for (let i = 0; i < audios.length; i++) {
    const audioKey = `audio/${row.id}/${i}`;
    if (i < 2) {
      const p = cutPreview(songs[i], 40, PREVIEW_FROM);
      await env.BLOBS.put(`preview/${row.id}/${i}`, p.bytes, {metadata: {contentType: 'audio/mpeg', from: PREVIEW_FROM, start: p.start, total: p.total}});
    }
    let coverUrl: string | null = null;
    if (covers[i]) {
      const coverKey = `cover/${row.id}/${i}`;
      await putUrl(env, coverKey, covers[i].url, covers[i].mime);
      coverUrl = `/api/media/${coverKey}`;
    }
    takes.push({audioUrl: `/api/media/${audioKey}`, coverUrl, durationSec: null});
  }
  // "Giong cua toi": doi giong truoc khi bao xong (thieu cau hinh thi giao ban ca si AI)
  const mine = (JSON.parse(row.answers) as Answers).studio?.mine;
  const next: Stage = mine && svcConfigured(env) ? 'voice' : 'ready';
  await save(env, row.id, {stage: next, takes: JSON.stringify(takes), cost_usd: row.cost_usd + costOf(res), ...(next === 'voice' ? {submitted_at: Date.now()} : {ready_at: Date.now()})});
  await logSpend(env, 'runninghub', 'song', costOf(res), undefined, took);
  if (next === 'ready') await deliverReadyEmail(env, row.id);
}

/** Doi giong tung ban; loi thi giu ban ca si AI. Xong thi danh dau ban da doi (singerUrl = ban goc) va chuyen 'ready'. */
async function stepVoice(env: Env, row: Row) {
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  const finish = async (doneIdx: number[], cost: number) => {
    const out = takes.map((t, i) => (doneIdx.includes(i) ? {...t, singerUrl: `/api/media/audio/${row.id}/${i}s`} : t));
    await save(env, row.id, {stage: 'ready', ready_at: Date.now(), takes: JSON.stringify(out), cost_usd: row.cost_usd + cost});
    await deliverReadyEmail(env, row.id);
  };
  let job = await getVoiceJob(env, row.id);
  if (!job) {
    const mine = (JSON.parse(row.answers) as Answers).studio?.mine;
    try {
      if (!mine) throw new Error('Thiếu mẫu giọng');
      job = await startVoiceJob(env, row.id, mine.sample, takes.length);
    } catch (e) {
      await env.BLOBS.put(`voicejob/${row.id}`, JSON.stringify({startedAt: Date.now(), refUrl: '', takes: [], costUsd: 0, error: String(e)}), {expirationTtl: 7 * 86400});
      return finish([], 0);
    }
    await env.DB.prepare('UPDATE orders SET busy_until = NULL WHERE id = ?').bind(row.id).run();
    return;
  }
  if (!job.takes.length) return finish([], job.costUsd);
  if (!(await stepVoiceJob(env, row.id, job))) {
    await env.DB.prepare('UPDATE orders SET busy_until = NULL WHERE id = ?').bind(row.id).run();
    return;
  }
  return finish(job.takes.flatMap((t, i) => (t.status === 'done' ? [i] : [])), job.costUsd);
}

// ── Email "bai hat da xong" ─────────────────────────────────────────────────
// Gui qua Gmail SMTP, thu lai toi 5 lan (cho 30s, 1, 2, 4 phut...). Cron gui bu don con dang cho.
const MAX_EMAIL_ATTEMPTS = 5;
const EMAIL_LEASE_MS = 60_000;

export async function deliverReadyEmail(env: Env, id: string) {
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready' || row.email_status === 'sent' || row.email_status === 'skipped' || row.email_status === 'failed') return;
  const recipient = ((JSON.parse(row.answers) as Answers).email ?? '').trim() || row.owner_email || '';
  if (!recipient) {
    // Don studio chua dang nhap: khong co dia chi de gui
    await env.DB.prepare("UPDATE orders SET email_status = 'skipped' WHERE id = ? AND email_status != 'sent'").bind(id).run();
    return;
  }
  const user = env.SMTP_GMAIL_USER?.trim();
  const password = env.SMTP_GMAIL_APP_PASSWORD;
  if (!user || !password) {
    await env.DB.prepare("UPDATE orders SET email_status = 'unconfigured', email_error = 'Gmail SMTP chưa được cấu hình' WHERE id = ? AND email_status != 'sent'")
      .bind(id)
      .run();
    return;
  }
  const now = Date.now();
  // Giu cho 60s de request khac / cron khong gui trung
  const claim = await env.DB.prepare(
    `UPDATE orders SET email_status = 'sending', email_attempts = email_attempts + 1, email_busy_until = ?, email_error = NULL
     WHERE id = ? AND stage = 'ready' AND email_status IN ('pending','unconfigured','sending')
       AND email_next_attempt_at <= ? AND (email_busy_until IS NULL OR email_busy_until < ?)`,
  )
    .bind(now + EMAIL_LEASE_MS, id, now, now)
    .run();
  if (claim.meta.changes !== 1) return;
  const attempt = (row.email_attempts ?? 0) + 1;
  const origin = appOrigin(env);
  const view = toView(row);
  const mail = songReadyEmail(view, origin, await mailCoverUrl(row.owner_token, view.takes[0]?.coverUrl));
  try {
    await sendGmailSmtp({user, password, recipient, fromName: 'Solsong', subject: mail.subject, text: mail.text, html: mail.html});
    await env.DB.prepare("UPDATE orders SET email_status = 'sent', email_sent_at = ?, email_error = NULL, email_busy_until = NULL WHERE id = ? AND email_status = 'sending'")
      .bind(Date.now(), id)
      .run();
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 240);
    const status = attempt >= MAX_EMAIL_ATTEMPTS ? 'failed' : 'pending';
    const next = Date.now() + Math.min(6 * 60 * 60_000, 30_000 * 2 ** (attempt - 1));
    await env.DB.prepare("UPDATE orders SET email_status = ?, email_error = ?, email_next_attempt_at = ?, email_busy_until = NULL WHERE id = ? AND email_status = 'sending'")
      .bind(status, message, next, id)
      .run();
  }
}

/** Gui lai email (vd sau khi sua cau hinh SMTP). Don da gui hoac don cu (skipped) thi khong gui. */
export async function retryReadyEmail(env: Env, id: string) {
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready') throw new Error('Bài hát chưa sẵn sàng.');
  if (row.email_status === 'sent' || row.email_status === 'skipped') throw new Error('Email này không thể gửi lại.');
  if (row.email_status === 'sending' && (row.email_busy_until ?? 0) > Date.now()) throw new Error('Email đang được gửi.');
  await env.DB.prepare(
    "UPDATE orders SET email_status = 'pending', email_attempts = 0, email_error = NULL, email_next_attempt_at = 0, email_busy_until = NULL WHERE id = ? AND email_status != 'sent'",
  )
    .bind(id)
    .run();
  await deliverReadyEmail(env, id);
}

// ── Ban acoustic (mua kem) ──────────────────────────────────────────────────
/** Gui Suno thu ban acoustic cho don da xong. Moi don chi thu 1 lan (thu lai neu lan truoc loi). */
export async function startAcoustic(env: Env, id: string): Promise<void> {
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready' || !row.lyrics) throw new Error('Bài hát chưa xong.');
  const entitled = await env.DB.prepare('SELECT 1 AS yes FROM entitlements_all WHERE order_id = ? AND product_id = ? LIMIT 1').bind(id, 'acoustic').first<{yes: number}>();
  if (!entitled) throw new Error('Bản acoustic chưa được mua.');
  if (row.acoustic && (JSON.parse(row.acoustic) as Acoustic).status !== 'failed') return;
  const a: Answers = JSON.parse(row.answers);
  const brief: Brief = JSON.parse(row.brief);
  const d = direct(a, brief.voice, true);
  const sections: LyricSection[] = JSON.parse(row.lyrics).sections;
  const task = await tracked(env, 'acoustic', submitSunoCustom(env.RUNNINGHUB_API_KEY, {
    title: `${row.title ?? `Bài hát cho ${brief.name}`} (Acoustic)`,
    lyrics: tagLyrics(sections),
    tags: d.tags,
    negativeTags: `${excludeStyles(a, brief.voice, true)}, drums`,
    vocalGender: d.vocalGender,
    durationSec: songSeconds(a, sections),
  }));
  const acoustic: Acoustic = {status: 'running', task, submittedAt: Date.now()};
  await env.DB.prepare('UPDATE orders SET acoustic = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(acoustic), Date.now(), id).run();
}

/** Cho bao lau truoc lan thu thu 2, 3... (phut). Het danh sach thi bao loi cho khach. */
const ACOUSTIC_RETRY_MIN = [1, 5, 15, 60, 180];

/**
 * Lam viec "thu ban acoustic" ma luc chot thanh toan da ghi vao fulfillment_jobs. Goi khi khach mo don va trong cron,
 * nen khong phu thuoc trinh duyet co quay lai trang hay khong. Moi lan thu duoc giu cho bang `attempts` de khong gui Suno 2 lan.
 */
export async function fulfillAcoustic(env: Env, id: string): Promise<void> {
  const job = await env.DB.prepare(
    `SELECT job_id, attempts, updated_at FROM fulfillment_jobs WHERE order_id = ? AND product_id = 'acoustic' AND status IN ('QUEUED','PROCESSING','RETRYING') LIMIT 1`,
  )
    .bind(id)
    .first<{job_id: string; attempts: number; updated_at: number}>();
  if (!job) return;
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready') return;
  const now = Date.now();
  const mark = (status: string, attempts: number) =>
    env.DB.prepare('UPDATE fulfillment_jobs SET status = ?, attempts = ?, updated_at = ? WHERE job_id = ? AND attempts = ?').bind(status, attempts, now, job.job_id, job.attempts).run();
  const ac: Acoustic | null = row.acoustic ? JSON.parse(row.acoustic) : null;
  if (ac?.status === 'ready') return void (await mark('COMPLETED', job.attempts));
  if (ac?.status === 'running') return;
  if (job.attempts > ACOUSTIC_RETRY_MIN.length) return void (await mark('FAILED', job.attempts));
  if (job.attempts && now - job.updated_at < ACOUSTIC_RETRY_MIN[job.attempts - 1] * 60_000) return;
  if ((await mark('PROCESSING', job.attempts + 1)).meta.changes !== 1) return;
  try {
    await startAcoustic(env, id);
  } catch (e) {
    // Vi het tien khong phai loi cua don: thu lai moi 15 phut toi khi nap, khong tinh het luot
    const attempts = isBalanceError(e) ? Math.min(job.attempts + 1, 3) : job.attempts + 1;
    await env.DB.prepare("UPDATE fulfillment_jobs SET status = 'RETRYING', attempts = ? WHERE job_id = ?").bind(attempts, job.job_id).run();
  }
}

/** Con dang cho thu (hoac cho thu lai) ban acoustic da mua. */
export async function acousticPending(env: Env, id: string): Promise<boolean> {
  return !!(await env.DB.prepare(`SELECT 1 FROM fulfillment_jobs WHERE order_id = ? AND product_id = 'acoustic' AND status IN ('QUEUED','PROCESSING','RETRYING') LIMIT 1`).bind(id).first());
}

/** Hoi Suno ban acoustic dang thu. Dung chung khoa busy_until (don da o stage 'ready' nen khong tranh voi pipeline chinh). */
export async function advanceAcoustic(env: Env, id: string): Promise<void> {
  const row = await getRow(env, id);
  if (!row?.acoustic || row.stage !== 'ready') return;
  const ac: Acoustic = JSON.parse(row.acoustic);
  if (ac.status !== 'running') return;
  const now = Date.now();
  const locked = await env.DB.prepare('UPDATE orders SET busy_until = ? WHERE id = ? AND (busy_until IS NULL OR busy_until < ?)')
    .bind(now + 90_000, id, now)
    .run();
  if (locked.meta.changes !== 1) return;
  const finish = async (next: Acoustic, cost = 0) => {
    if (next.status === 'failed') await logFail(env, 'runninghub', 'acoustic', new Error(next.error), now - ac.submittedAt);
    await env.DB.prepare('UPDATE orders SET acoustic = ?, cost_usd = cost_usd + ?, updated_at = ?, busy_until = NULL WHERE id = ?')
      .bind(JSON.stringify(next), cost, Date.now(), id)
      .run();
  };
  try {
    const res = await queryTask(env.RUNNINGHUB_API_KEY, ac.task);
    await keepRaw(env.BLOBS, res);
    if (isFailure(res.status)) {
      await finish({...ac, status: 'failed', error: `Suno lỗi: ${res.errorMessage || res.errorCode || res.status}`});
      return;
    }
    if (!isSuccess(res.status)) {
      if (now - ac.submittedAt > SUNO_TIMEOUT_MS) await finish({...ac, status: 'failed', error: 'Suno quá 15 phút chưa xong'});
      else await env.DB.prepare('UPDATE orders SET busy_until = NULL WHERE id = ?').bind(id).run();
      return;
    }
    // Suno luon ra 2 ban: chi giu ban dau
    const [audio] = songsOf(res);
    if (!audio) {
      await finish({...ac, status: 'failed', error: 'Suno không trả file nhạc'});
      return;
    }
    const audioKey = `audio/${id}/acoustic`;
    const p = cutPreview(await putSong(env, audioKey, audio.url), 40, PREVIEW_FROM);
    await env.BLOBS.put(`preview/${id}/acoustic`, p.bytes, {metadata: {contentType: 'audio/mpeg', from: PREVIEW_FROM, start: p.start, total: p.total}});
    const [cover] = outputsOf(res, 'image');
    let coverUrl: string | null = null;
    if (cover) {
      await putUrl(env, `cover/${id}/acoustic`, cover.url, cover.mime);
      coverUrl = `/api/media/cover/${id}/acoustic`;
    }
    const take: Take = {audioUrl: `/api/media/${audioKey}`, coverUrl, durationSec: null};
    await finish({...ac, status: 'ready', take, cost: costOf(res)}, costOf(res));
    await logSpend(env, 'runninghub', 'acoustic', costOf(res), undefined, now - ac.submittedAt);
  } catch (e) {
    if (await songLater(env, id, e, ac.submittedAt)) return;
    await finish({...ac, status: 'failed', error: e instanceof Error ? e.message : String(e)});
  }
}

// ── Tao lai sau khi thanh toan (toi da 2 luot, moi luot 2 ban moi) ─────────
/** 1 luot tao lai luu trong orders.regens. status: 'lyrics' (dang viet loi) → 'running' (Suno) → 'ready' | 'failed'. */
type Regen = {
  mode: RegenMode;
  status: 'lyrics' | 'running' | 'ready' | 'failed';
  task?: string;
  submittedAt?: number;
  lyrics?: {title: string; sections: LyricSection[]};
  error?: string;
};

const regensOf = (row: Row): Regen[] => (row.regens ? JSON.parse(row.regens) : []);
/** Luot da dung: luot loi khong tinh. */
const usedRegens = (row: Row) => regensOf(row).filter(r => r.status !== 'failed').length;
/** Luot cua goi cong luot nhan vien tang. */
export const regensMax = (row: Pick<Row, 'bonus_regens'>) => MAX_REGENS + (row.bonus_regens ?? 0);

/** Loi cua 1 ban: ban tao lai dung loi cua luot do, con lai (va ban acoustic) dung loi goc. */
export function lyricsOf(row: Row, take: string): LyricSection[] {
  const base: LyricSection[] = row.lyrics ? JSON.parse(row.lyrics).sections : [];
  if (!/^\d+$/.test(take)) return base;
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  const r = takes[Number(take)]?.round ?? 0;
  if (!r) return base;
  const done = regensOf(row).filter(x => x.status === 'ready');
  return done[r - 1]?.lyrics?.sections ?? base;
}

/** Bat dau 1 luot tao lai. Giu loi: loi cua ban dang chon gui di; viet loi moi: AI viet o buoc sau (cron / lan hoi tiep). */
export async function startRegen(env: Env, id: string, mode: RegenMode): Promise<void> {
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready' || !row.lyrics) throw new Error('Bài hát chưa xong.');
  if (!row.unlocked_at) throw new Error('Mở khoá bài hát trước khi tạo lại.');
  const list = regensOf(row);
  if (list.some(r => r.status === 'lyrics' || r.status === 'running')) throw new Error('Đang tạo lại, chờ xong lượt này nhé.');
  if (usedRegens(row) >= regensMax(row)) throw new Error('Đã dùng hết lượt tạo lại.');
  if (mode === 'lyrics' && isOwn(JSON.parse(row.answers))) throw new Error('Bài dùng lời của bạn chỉ tạo lại giai điệu.');
  const kept = list.filter(r => r.status !== 'failed');
  let next: Regen;
  if (mode === 'music') {
    const sections = lyricsOf(row, sentTake(row));
    const task = await tracked(env, 'regen', submitRegen(env, row, sections));
    next = {mode, status: 'running', task, submittedAt: Date.now(), lyrics: {title: row.title ?? '', sections}};
  } else {
    next = {mode, status: 'lyrics', submittedAt: Date.now()};
  }
  // Ghi co dieu kien: 2 request cung luc thi chi 1 luot duoc ghi
  const r = await env.DB.prepare('UPDATE orders SET regens = ?, updated_at = ? WHERE id = ? AND COALESCE(regens, \'\') = ?')
    .bind(JSON.stringify([...kept, next]), Date.now(), id, row.regens ?? '')
    .run();
  if (r.meta.changes !== 1) throw new Error('Đang tạo lại, chờ xong lượt này nhé.');
}

function submitRegen(env: Env, row: Row, sections: LyricSection[]) {
  const a: Answers = JSON.parse(row.answers);
  const brief: Brief = JSON.parse(row.brief);
  const d = direct(a, brief.voice);
  // Ban chinh co dao dien thi giu cung style, exclude va phoi khi
  const dir = brief.direction;
  return submitSunoCustom(env.RUNNINGHUB_API_KEY, {
    title: row.title ?? `Bài hát cho ${brief.name}`,
    lyrics: tagLyrics(sections, dir?.arrangement),
    tags: dir?.tags ?? d.tags,
    negativeTags: dir?.negative ?? excludeStyles(a, brief.voice),
    vocalGender: d.vocalGender,
    durationSec: songSeconds(a, sections),
  });
}

/** Viet loi moi cho luot tao lai: 1 lan viet + toi da 1 lan sua theo critic (it hon luot dau cho nhanh). */
async function writeNewLyrics(env: Env, row: Row): Promise<{parsed: {title: string; sections: LyricSection[]}; tokens: number}> {
  const brief: Brief = JSON.parse(row.brief);
  const prev: LyricSection[] = row.lyrics ? JSON.parse(row.lyrics).sections : [];
  let feedback = NEW_VERSION_FEEDBACK;
  let tokens = 0;
  let last: {title: string; sections: LyricSection[]} | null = null;
  for (let i = 0; i < 2; i++) {
    const out = await askLlm(env, 'write', {system: LYRICIST_SYSTEM, user: lyricistUser(brief, feedback, prev)});
    tokens += out.usage.input + out.usage.output;
    last = parseLyricsJson(out.text);
    const c = review(JSON.parse(row.answers), brief, last.sections);
    if (!c.issues.length) break;
    feedback = `${NEW_VERSION_FEEDBACK} ${[...c.issues, ...c.notes].join('; ')}`;
  }
  return {parsed: last!, tokens};
}

/** Day luot tao lai dang do. Dung chung khoa busy_until voi ban acoustic (don da 'ready'). */
export async function advanceRegen(env: Env, id: string): Promise<void> {
  const row = await getRow(env, id);
  if (!row?.regens || row.stage !== 'ready') return;
  const list = regensOf(row);
  const i = list.findIndex(r => r.status === 'lyrics' || r.status === 'running');
  if (i < 0) return;
  const cur = list[i];
  const now = Date.now();
  const locked = await env.DB.prepare('UPDATE orders SET busy_until = ? WHERE id = ? AND (busy_until IS NULL OR busy_until < ?)')
    .bind(now + (cur.status === 'lyrics' ? 300_000 : 90_000), id, now)
    .run();
  if (locked.meta.changes !== 1) return;
  const put = async (next: Regen, extra: {takes?: Take[]; cost?: number; tokens?: number} = {}) => {
    if (next.status === 'failed' && cur.status === 'running') await logFail(env, 'runninghub', 'regen', new Error(next.error), now - (cur.submittedAt ?? now));
    const all = list.map((r, j) => (j === i ? next : r));
    await env.DB.prepare(
      'UPDATE orders SET regens = ?, takes = COALESCE(?, takes), cost_usd = cost_usd + ?, llm_tokens = llm_tokens + ?, updated_at = ?, busy_until = NULL WHERE id = ?',
    )
      .bind(JSON.stringify(all), extra.takes ? JSON.stringify(extra.takes) : null, extra.cost ?? 0, extra.tokens ?? 0, Date.now(), id)
      .run();
  };
  try {
    if (cur.status === 'lyrics') {
      const {parsed, tokens} = await writeNewLyrics(env, row);
      const task = await tracked(env, 'regen', submitRegen(env, row, parsed.sections));
      await put({...cur, status: 'running', task, submittedAt: Date.now(), lyrics: {title: parsed.title, sections: parsed.sections}}, {tokens});
      return;
    }
    const res = await queryTask(env.RUNNINGHUB_API_KEY, cur.task!);
    await keepRaw(env.BLOBS, res);
    if (isFailure(res.status)) return void (await put({...cur, status: 'failed', error: `Suno lỗi: ${res.errorMessage || res.errorCode || res.status}`}));
    if (!isSuccess(res.status)) {
      if (now - (cur.submittedAt ?? now) > SUNO_TIMEOUT_MS) await put({...cur, status: 'failed', error: 'Suno quá 15 phút chưa xong'});
      else await env.DB.prepare('UPDATE orders SET busy_until = NULL WHERE id = ?').bind(id).run();
      return;
    }
    const audios = songsOf(res);
    const covers = outputsOf(res, 'image');
    if (!audios.length) return void (await put({...cur, status: 'failed', error: 'Suno không trả file nhạc'}));
    const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
    const round = list.filter((r, j) => j < i && r.status === 'ready').length + 1;
    const first = takes.length;
    await Promise.all(audios.slice(0, 2).map((x, k) => putSong(env, `audio/${id}/${first + k}`, x.url)));
    for (let k = 0; k < Math.min(2, audios.length); k++) {
      const n = takes.length;
      let coverUrl: string | null = null;
      if (covers[k]) {
        await putUrl(env, `cover/${id}/${n}`, covers[k].url, covers[k].mime);
        coverUrl = `/api/media/cover/${id}/${n}`;
      }
      takes.push({audioUrl: `/api/media/audio/${id}/${n}`, coverUrl, durationSec: null, round});
    }
    await put({...cur, status: 'ready'}, {takes, cost: costOf(res)});
    await logSpend(env, 'runninghub', 'regen', costOf(res), undefined, now - (cur.submittedAt ?? now));
  } catch (e) {
    if (cur.status === 'running' && (await songLater(env, id, e, cur.submittedAt ?? now))) return;
    await put({...cur, status: 'failed', error: e instanceof Error ? e.message : String(e)});
  }
}

function regenViews(row: Row): RegenView[] {
  return regensOf(row).map(r => ({
    mode: r.mode,
    status: r.status === 'ready' ? 'ready' : r.status === 'failed' ? 'failed' : 'running',
    stage: r.status === 'lyrics' ? 'lyrics' : 'music',
    lyrics: r.status === 'ready' ? (r.lyrics?.sections ?? null) : null,
    error: publicError(r.error ?? null),
  }));
}

function acousticView(raw: string | null): AcousticView | null {
  if (!raw) return null;
  const ac: Acoustic = JSON.parse(raw);
  return {status: ac.status, take: ac.take ?? null, error: publicError(ac.error ?? null)};
}

async function putUrl(env: Env, key: string, url: string, contentType: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Tải file kết quả lỗi ${r.status}`);
  const buf = await r.arrayBuffer();
  await env.BLOBS.put(key, buf, {metadata: {contentType}});
}

// ── View cho client ─────────────────────────────────────────────────────────
/** Loi do code minh viet cho khach (kiem tra noi dung, doc loi): giu nguyen. Con lai (nha cung cap, mang, model) thi khong lo ra. */
const CANCELLED = 'Đơn này đã được Solsong huỷ. Bạn cần hỗ trợ thì gửi yêu cầu ở trang Khiếu nại nhé.';
const CUSTOMER_ERRORS = [/^Đơn này đã được Solsong huỷ/, /^Nội dung chưa phù hợp/, /^Không đọc được lời/, /^Bài dùng lời của bạn/];

/** Loi hien cho khach. Loi goc van nam trong D1 (orders.error) de nguoi van hanh xem. */
export function publicError(e: string | null): string | null {
  if (!e) return null;
  if (CUSTOMER_ERRORS.some(r => r.test(e))) return e;
  return 'Hệ thống tạo nhạc đang tạm gián đoạn. Bạn thử lại sau ít phút nhé.';
}
export function toView(row: Row): OrderView {
  const brief: Brief = JSON.parse(row.brief);
  const answers: Answers = JSON.parse(row.answers);
  const own = isOwn(answers);
  const myVoice = !!answers.studio?.mine;
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  let stage: AgentKey = 'lyricist';
  if (row.stage === 'lyrics') stage = own ? 'director' : row.round === 0 ? 'lyricist' : 'critic';
  else if (row.stage === 'producer') stage = 'producer';
  else if (row.stage === 'voice') stage = 'voice';
  else if (row.stage === 'ready') stage = 'qc';
  else if (row.stage === 'failed') stage = row.rh_task_id ? 'producer' : own ? 'director' : row.lyrics ? 'critic' : 'lyricist';
  const lyrics = row.lyrics ? (JSON.parse(row.lyrics).sections as LyricSection[]) : null;
  return {
    id: row.id,
    writer: row.writer,
    ownLyrics: own,
    round: row.round,
    critic: row.critic ? JSON.parse(row.critic) : null,
    status: row.stage === 'ready' ? 'ready' : row.stage === 'failed' ? 'failed' : 'running',
    stage,
    error: publicError(row.error),
    title: row.title,
    recipient: brief.name,
    lyrics: row.stage === 'ready' ? lyrics : null,
    takes,
    acoustic: acousticView(row.acoustic),
    regens: regenViews(row),
    regensMax: regensMax(row),
    createdAt: row.created_at,
    unlocked: !!row.unlocked_at,
    unlockedAt: row.unlocked_at,
    chosen: row.chosen ?? null,
    pick: row.unlocked_at ? sentTake(row) : null,
    dlPaid: !!row.dl_paid,
    karaokePaid: !!row.karaoke_paid,
    karaokeFree: row.karaoke_paid === 2,
    shareCode: row.share_code ?? null,
    sender: brief.sender,
    dedication: brief.dedication,
    occasion: brief.occLabel,
    emailStatus: row.email_status,
    emailError: row.email_error,
    myVoice,
    voiceFailed: myVoice && row.stage === 'ready' && takes.some(t => !t.round && !t.singerUrl),
    ...(row.stage === 'failed' ? {answers: {...answers, email: '', phone: ''}} : {}),
  };
}

// ── Mo khoa, goi tai ve, link chia se (v1.8). Thanh toan van gia lap. ───────
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const newCode = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => CODE_CHARS[b % CODE_CHARS.length]).join('');

/** Mo khoa bai: chon ban, cap ma trang nghe, tuy chon mua goi tai ve, karaoke. Goi lai thi chi cap nhat lua chon. */
export async function unlockOrder(env: Env, id: string, o: {chosen: number; download: boolean; karaoke: boolean}) {
  const row = await getRow(env, id);
  if (!row || row.stage !== 'ready') throw new Error('Bài hát chưa xong.');
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  if (!takes[o.chosen]) throw new Error('Không có bản nhạc này.');
  const code = row.share_code ?? newCode();
  await env.DB.prepare(
    `UPDATE orders SET unlocked_at = COALESCE(unlocked_at, ?), chosen = ?, pick = ?, dl_paid = MAX(dl_paid, ?), karaoke_paid = MAX(karaoke_paid, ?),
       share_code = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(Date.now(), o.chosen, String(o.chosen), o.download ? 1 : 0, o.karaoke ? 1 : 0, code, Date.now(), id)
    .run();
}

/**
 * Ban gui di (link chia se, album): ban khach chon sau cung o man ket qua, gom ca ban acoustic da thu xong.
 * Chua chon hoac ban khong con thi dung ban chon luc mo khoa.
 */
export function sentTake(row: Row): string {
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  const p = row.pick;
  if (p === 'acoustic' && acousticView(row.acoustic)?.take) return 'acoustic';
  if (p && /^\d+$/.test(p) && takes[Number(p)]) return p;
  return String(Math.max(0, row.chosen ?? 0));
}

/** Anh bia cua ban gui di (trang nghe, album, preview link). */
export function sentCover(row: Row): string | null {
  const take = sentTake(row);
  if (take === 'acoustic') return acousticView(row.acoustic)?.take?.coverUrl ?? null;
  const takes: Take[] = row.takes ? JSON.parse(row.takes) : [];
  return takes[Number(take)]?.coverUrl ?? takes.find(t => t.coverUrl)?.coverUrl ?? null;
}

/** Khach doi ban gui di sau khi da mo khoa. */
export async function pickTake(env: Env, id: string, take: string) {
  const row = await getRow(env, id);
  if (!row?.unlocked_at) throw new Error('Mở khoá bài hát trước.');
  if (sentTake({...row, pick: take}) !== take) throw new Error('Không có bản nhạc này.');
  await env.DB.prepare('UPDATE orders SET pick = ?, updated_at = ? WHERE id = ?').bind(take, Date.now(), id).run();
}

/** Mua goi tai ve sau khi da mo khoa (tu Album). */
export async function buyDownload(env: Env, id: string) {
  const r = await env.DB.prepare('UPDATE orders SET dl_paid = 1, updated_at = ? WHERE id = ? AND unlocked_at IS NOT NULL').bind(Date.now(), id).run();
  if (r.meta.changes !== 1) throw new Error('Mở khoá bài hát trước.');
}

/** Mua karaoke sau khi da mo khoa. */
export async function buyKaraoke(env: Env, id: string) {
  const r = await env.DB.prepare('UPDATE orders SET karaoke_paid = MAX(karaoke_paid, 1), updated_at = ? WHERE id = ? AND unlocked_at IS NOT NULL').bind(Date.now(), id).run();
  if (r.meta.changes !== 1) throw new Error('Mở khoá bài hát trước.');
}

export const getByShareCode = (env: Env, code: string) =>
  env.DB.prepare(
    // Chu bai dang cho xoa tai khoan, hoac bai bi go do bao cao vi pham: link chia se tam ngung
    'SELECT o.* FROM orders o LEFT JOIN users u ON u.email = o.owner_email WHERE o.share_code = ? AND o.unlocked_at IS NOT NULL AND u.delete_at IS NULL AND o.removed_at IS NULL AND o.stage != \'deleted\'',
  )
    .bind(code)
    .first<Row>();

/** Anh bia cua ban gui di, kem ma chia se: /api/media/cover khong mo cho nguoi nghe khi thieu ma nay. */
export function sharedCover(row: Row): string | null {
  const url = sentCover(row);
  return url?.startsWith('/api/media/cover/') && row.share_code ? `${url}?share=${encodeURIComponent(row.share_code)}` : url;
}

/** Ban nhac cua link chia se: ban khach chon gui di. */
export function shareView(row: Row) {
  const brief: Brief = JSON.parse(row.brief);
  const take = sentTake(row);
  return {
    code: row.share_code!,
    orderId: row.id,
    title: row.title ?? `Bài hát cho ${brief.name}`,
    recipient: brief.name,
    sender: brief.sender,
    dedication: brief.dedication,
    lyrics: lyricsOf(row, take),
    audioUrl: `/api/media/audio/${row.id}/${take}`,
    coverUrl: sharedCover(row),
    take,
    dlPaid: !!row.dl_paid,
  };
}

export type OrderRow = Row;

// ── Nhan vien xu ly don (/admin) ────────────────────────────────────────────
export const MAX_RERUNS = 3;
/**
 * Chay lai don loi tu dung buoc hong: co loi bai va phong cach roi thi chi gui lai buoc tao nhac, chua co thi viet loi lai.
 * Giu cho truoc khi goi nha cung cap nen bam hai lan chi gui mot. Tra false: don khong con loi, hoac vua duoc chay lai.
 */
export async function rerunOrder(env: Env, id: string): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare(`UPDATE orders SET reruns = reruns + 1, rerun_at = ? WHERE id = ? AND stage = 'failed' AND cancelled_at IS NULL AND replaced_by IS NULL
    AND reruns < ? AND (rerun_at IS NULL OR rerun_at < ?)`).bind(now, id, MAX_RERUNS, now - 60_000).run();
  if (r.meta.changes !== 1) return false;
  const row = (await getRow(env, id))!;
  try {
    await resume(env, row, now);
  } catch (e) {
    // Gui khong duoc (vd vi het tien): khong tinh luot
    await env.DB.prepare('UPDATE orders SET reruns = reruns - 1 WHERE id = ?').bind(id).run();
    throw e;
  }
  return true;
}
async function resume(env: Env, row: Row, now: number) {
  const id = row.id;
  // Da co nhac, chi hong o buoc doi giong
  if (row.takes) await save(env, id, {stage: 'voice', error: null, submitted_at: now});
  else if (row.lyrics && row.tags) {
    const task = await tracked(env, 'song', submitRegen(env, row, JSON.parse(row.lyrics).sections));
    await save(env, id, {stage: 'producer', error: null, rh_task_id: task, submitted_at: Date.now()});
  } else await save(env, id, {stage: 'lyrics', error: null, round: 0, feedback: null, lyrics: null, critic: null});
}
/** Huy: dua ve trang thai loi co cau bao rieng, moi buoc chay ngam dung tai day. Khong xoa gi. */
export async function cancelOrder(env: Env, id: string, reason: string): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare(`UPDATE orders SET stage = 'failed', error = ?, cancelled_at = ?, cancel_reason = ?, redo_at = NULL, updated_at = ?
    WHERE id = ? AND cancelled_at IS NULL AND replaced_by IS NULL AND stage != 'deleted' AND COALESCE(json_extract(sing_video, '$.shoot.stage'), 'ready') IN ('ready','failed')`).bind(CANCELLED, now, reason, now, id).run();
  return r.meta.changes === 1;
}

/** Cron: day cac don dang do (khach da dong tab). */
export async function sweep(env: Env) {
  const {results} = await env.DB.prepare(
    `SELECT id FROM orders WHERE stage IN ('lyrics','producer','voice') AND (busy_until IS NULL OR busy_until < ?) ORDER BY updated_at LIMIT 10`,
  )
    .bind(Date.now())
    .all<{id: string}>();
  await Promise.all(results.map(r => advance(env, r.id)));
  const {results: bought} = await env.DB.prepare(
    `SELECT j.order_id AS id FROM fulfillment_jobs j JOIN orders o ON o.id = j.order_id
     WHERE j.product_id = 'acoustic' AND j.status IN ('QUEUED','PROCESSING','RETRYING') AND o.stage = 'ready' ORDER BY j.updated_at LIMIT 10`,
  ).all<{id: string}>();
  // Mot don loi khong duoc chan cac viec con lai cua cron
  await Promise.all(bought.map(r => fulfillAcoustic(env, r.id).catch(() => {})));
  const {results: acoustic} = await env.DB.prepare(
    `SELECT id FROM orders WHERE stage = 'ready' AND json_extract(acoustic, '$.status') = 'running'
     AND (busy_until IS NULL OR busy_until < ?) LIMIT 10`,
  )
    .bind(Date.now())
    .all<{id: string}>();
  await Promise.all(acoustic.map(r => advanceAcoustic(env, r.id)));
  const {results: regens} = await env.DB.prepare(
    `SELECT id FROM orders WHERE stage = 'ready' AND (regens LIKE '%"status":"lyrics"%' OR regens LIKE '%"status":"running"%')
     AND (busy_until IS NULL OR busy_until < ?) LIMIT 10`,
  )
    .bind(Date.now())
    .all<{id: string}>();
  await Promise.all(regens.map(r => advanceRegen(env, r.id)));
  const {results: emailJobs} = await env.DB.prepare(
    `SELECT id FROM orders WHERE stage = 'ready' AND email_status IN ('pending','unconfigured','sending')
     AND email_next_attempt_at <= ? AND (email_busy_until IS NULL OR email_busy_until < ?) LIMIT 10`,
  )
    .bind(Date.now(), Date.now())
    .all<{id: string}>();
  await Promise.all(emailJobs.map(r => deliverReadyEmail(env, r.id)));
}
