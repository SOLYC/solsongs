// Music Director: phan tich cau chuyen truoc khi viet loi, dao dien am nhac sau khi chot loi.
// AI chi goi y; code kiem, cat gon va ghep. Loi o buoc nao thi bo buoc do, dung bang style cu (pipeline.direct).
import type {LyricSection} from '../shared/catalog';
import {lyricsText} from './llm';
import {ANALYST_SYSTEM, analystUser, DIRECTOR_SYSTEM, directorUser, type DirectorInput} from './prompts';
import type {Brief, Env} from './pipeline';

/** Model cho 2 buoc nay: nhanh, viet mo ta am thanh tieng Anh tot. Loi tam thoi thi lyricsText tu chuyen OpenAI. */
export const DIRECTOR_MODEL = 'anthropic/claude-sonnet-5.5';

export type StoryAnalysis = {narrator: string; recipient: string; emotion: string; details: string[]; message: string};

type SectionKey = 'intro' | 'verse' | 'prechorus' | 'chorus' | 'bridge' | 'finalChorus' | 'outro';
const SECTION_KEYS: SectionKey[] = ['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'finalChorus', 'outro'];

/** Ket qua da ghep, luu trong brief.direction de luot tao lai dung lai. */
export type Direction = {tags: string; negative: string; arrangement: Partial<Record<SectionKey, string>>; bpm: number};

export const directorOff = (env: Env) => env.MUSIC_DIRECTOR === 'off';

function jsonOf(text: string): any {
  const raw = text.replace(/^```(?:json)?\s*|\s*```$/g, '');
  return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
}

/** Mot cum mo ta: bo ky tu lam Suno hieu nham (ngoac, hai cham, xuong dong), bo "giong ai do", cat o dau phay. */
export function clean(s: unknown, max: number): string {
  let t = String(s ?? '')
    .replace(/[\[\](){}<>"“”:;|\n\r\t]+/g, ' ')
    .replace(/\b(in the style of|sounds? like|similar to|inspired by|reminiscent of)\b[^,.]*/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/(,\s*)+/g, ', ')
    .replace(/^[,.\s]+|[,.\s]+$/g, '');
  if (t.length > max) t = t.slice(0, t.lastIndexOf(',', max) > max / 2 ? t.lastIndexOf(',', max) : max).replace(/[,\s]+$/, '');
  return t;
}

/** Phan tich cau chuyen. Tra null neu AI loi hoac tra sai dang (khong chan viec viet loi). */
export async function analyzeStory(env: Env, b: Brief): Promise<{analysis: StoryAnalysis; tokens: number} | null> {
  try {
    const out = await lyricsText(env, {model: DIRECTOR_MODEL, system: ANALYST_SYSTEM, user: analystUser(b)});
    const o = jsonOf(out.text);
    const one = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const analysis: StoryAnalysis = {
      narrator: one(o.narrator),
      recipient: one(o.recipient),
      emotion: one(o.emotion),
      details: (Array.isArray(o.details) ? o.details : []).map(one).filter(Boolean).slice(0, 6),
      message: one(o.message),
    };
    if (!analysis.emotion || !analysis.details.length) return null;
    return {analysis, tokens: out.usage.input + out.usage.output};
  } catch (e) {
    console.warn('analyzeStory failed', e instanceof Error ? e.message : e);
    return null;
  }
}

export type DirectInput = DirectorInput & {
  /** Cum dau cua style, luon dung dau (the loai khach chon). */
  anchor: string;
  /** Mo ta giong theo lua chon cua khach: luon giu, AI chi them mau. */
  voiceTags: string;
  /** Exclude theo luat (giong nguoc gioi, rap, ...): luon giu. */
  baseNegative: string;
  /** BPM khach chon trong studio: giu dung, khong cho AI doi. */
  fixedBpm?: number;
};

/** Dao dien am nhac. Tra null neu AI loi; ham goi dung bang style cu. */
export async function directMusic(env: Env, d: DirectInput): Promise<{direction: Direction; tokens: number} | null> {
  try {
    const out = await lyricsText(env, {model: DIRECTOR_MODEL, system: DIRECTOR_SYSTEM, user: directorUser(d)});
    const o = jsonOf(out.text);
    const style = clean(o.style, 480);
    if (style.split(',').length < 4) return null;
    const vocal = clean(o.vocal, 180);
    const [lo, hi] = d.bpmRange;
    const n = Math.round(Number(o.bpm));
    const bpm = d.fixedBpm ?? (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : Math.round((lo + hi) / 2));
    const arrangement: Direction['arrangement'] = {};
    for (const k of SECTION_KEYS) {
      const cue = clean(o.arrangement?.[k], 70);
      if (cue) arrangement[k] = cue;
    }
    return {
      direction: {
        tags: mergeTags([d.anchor, style, d.voiceTags, vocal, 'Vietnamese vocals, clear Vietnamese diction', d.key ? `key of ${d.key}` : '', `${bpm} BPM`]),
        negative: mergeNegative(d.baseNegative, o.exclude, d),
        arrangement,
        bpm,
      },
      tokens: out.usage.input + out.usage.output,
    };
  } catch (e) {
    console.warn('directMusic failed', e instanceof Error ? e.message : e);
    return null;
  }
}

/** Ghep cac cum, bo cum trung (khong phan biet hoa thuong), toi da 1000 ky tu theo registry. */
export function mergeTags(parts: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts.flatMap(x => x.split(','))) {
    const t = p.trim();
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  let s = out.join(', ');
  if (s.length > 1000) s = s.slice(0, s.lastIndexOf(',', 1000));
  return s;
}

/** Exclude: giu luat cu, them toi da 5 muc cua AI nhung khong loai the loai, nhac cu, giong khach da chon. */
export function mergeNegative(base: string, extra: unknown, d: Pick<DirectInput, 'anchor' | 'instrument' | 'genre'>): string {
  const protect = `${d.anchor} ${d.instrument ?? ''} ${d.genre}`.toLowerCase().split(/[^a-z&]+/).filter(w => w.length >= 4 && !['vietnamese', 'lead', 'with'].includes(w));
  const items = (Array.isArray(extra) ? extra : [])
    .map(x => clean(x, 40).toLowerCase())
    .filter(x => x && !/vocal|voice|singer|vietnamese|lyric/.test(x) && !protect.some(w => x.includes(w)))
    .slice(0, 5);
  return mergeTags([base, ...items]);
}

const TAG: Record<LyricSection['kind'], string> = {
  intro: 'Intro', verse: 'Verse', prechorus: 'Pre-Chorus', chorus: 'Chorus', bridge: 'Bridge', outro: 'Outro',
};

/**
 * Loi gui Suno: nhan doan, co dao dien thi them goi y phoi khi sau dau hai cham ([Verse 1: sparse guitar]).
 * Bai du 10 phan: dieu khuc cuoi la Final Chorus.
 */
export function tagLyrics(sections: LyricSection[], arrangement?: Direction['arrangement']): string {
  let verse = 0;
  let pre = 0;
  let chorus = 0;
  const choruses = sections.filter(s => s.kind === 'chorus').length;
  const pres = sections.filter(s => s.kind === 'prechorus').length;
  return sections
    .map(s => {
      let tag = s.kind === 'verse' ? `Verse ${++verse}` : TAG[s.kind];
      if (s.kind === 'prechorus' && pres > 1) tag = `Pre-Chorus ${++pre}`;
      const final = s.kind === 'chorus' && ++chorus === choruses && choruses >= 3;
      if (final) tag = 'Final Chorus';
      const cue = arrangement ? (final ? arrangement.finalChorus ?? arrangement.chorus : arrangement[s.kind]) : undefined;
      return `[${cue ? `${tag}: ${cue}` : tag}]\n${s.lines.join('\n')}`;
    })
    .concat('[End]') // Suno dung sau Outro thay vi hat them mot dieu khuc
    .join('\n\n');
}
