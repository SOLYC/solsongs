// Bang hoi 4 buoc theo ref/solsongs-v3.5-full.html (truoc day 8 chuong): cot tien trinh ben trai, the cau hoi dang kinh ben phai.
import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {
  GENRES, MOODS, OCC_OWN, OCC_TEXT_MAX, VOICES, occLabel,
  decadeOptions, genreOptions, instOptions, moodOptions, occOptions, relOptions,
  tempoOptions, voiceOptions, type Answers, type Option,
} from '../shared/catalog';
import {addressError, addressOf, ASK_LABEL, pickAddress, relLabel, walkAddress} from '../shared/address';
import {checkOwnLyrics, OWN_LONG_WORDS, OWN_MAX_CHARS} from '../shared/ownLyrics';
import type {User} from './account';
import {EmailVerify} from './EmailVerify';
import {Turnstile, type TurnstileHandle} from './Turnstile';
import {StudioShell, WaveMark} from './StudioShell';

const BAR_COUNT = 11;
const MIN_MEMORY = 20;

type StepKey = 'who' | 'music' | 'story' | 'own' | 'send';
const STEPS_WRITE: StepKey[] = ['who', 'music', 'story', 'send'];
/** Khach co loi san: buoc Cau chuyen thay bang Loi bai hat. */
const STEPS_OWN: StepKey[] = ['who', 'music', 'own', 'send'];
const CHAPTER: Record<StepKey, [string, string]> = {
  who: ['Người ấy & dịp tặng', 'Người ấy, tên gọi và dịp tặng'],
  music: ['Giai điệu', 'Chọn chất nhạc cho câu chuyện'],
  story: ['Câu chuyện', 'Kỷ niệm, điều đặc biệt và lời nhắn'],
  own: ['Lời bài hát', 'Lời của bạn, giọng hát của Solsong'],
  send: ['Trao gửi', 'Sắp vang lên rồi'],
};
const VOICE_EMOJI: Record<string, string> = {male: '🎙️', female: '🎤', duet: '🎶', auto: '✨'};
const QUALITY_SPARKS = ['Luôn lo cho người khác', 'Hay cười', 'Chu đáo từng chút', 'Mạnh mẽ, kiên nhẫn', 'Hài hước'];
const MEMORY_SPARKS = ['Lần đầu gặp nhau, ', 'Có một ngày mưa, ', 'Câu nói quen thuộc nhất là “', 'Món ăn của nhà mình là ', 'Chuyến đi đáng nhớ nhất là '];

const cut = (s: string, n = 46) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function Chips({label, options, value, onPick, variant = '', emoji}: {
  label: string;
  options: Option[];
  value: string;
  onPick: (v: string) => void;
  variant?: string;
  emoji?: Record<string, string>;
}) {
  return (
    <div className={`chips ${variant}`} role="group" aria-label={label}>
      {options.map(o => (
        <button type="button" key={o.value} className={o.value === value ? 'chip on' : 'chip'} aria-pressed={o.value === value} onClick={() => onPick(o.value)}>
          {emoji?.[o.value] && <span className="em">{emoji[o.value]}</span>}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Dip tang: o "Khong can ly do" khi chon thi thanh o nhap dip rieng (v3.5). */
function OccChips({a, onPick, onText}: {a: Answers; onPick: (v: string) => void; onText: (v: string) => void}) {
  const box = useRef<HTMLInputElement>(null);
  const [isTyping, setIsTyping] = useState(false);
  useEffect(() => {
    if (isTyping) box.current?.focus({preventScroll: true});
  }, [isTyping]);
  return (
    <div className="chips big occ" role="group" aria-label="Dịp tặng">
      {occOptions.map(o =>
        o.value === OCC_OWN && a.occ === OCC_OWN ? (
          <span key={o.value} className="chip on typing">
            <input ref={box} value={a.occText ?? ''} maxLength={OCC_TEXT_MAX} placeholder="Nhập dịp hoặc lý do của bạn…" aria-label="Dịp hoặc lý do tặng bài hát (không bắt buộc)" autoComplete="off" onChange={e => onText(e.target.value)} />
          </span>
        ) : (
          <button type="button" key={o.value} className={o.value === a.occ ? 'chip on' : 'chip'} aria-pressed={o.value === a.occ} onClick={() => { onPick(o.value); setIsTyping(o.value === OCC_OWN); }}>
            <span>{o.value === OCC_OWN && a.occText?.trim() ? a.occText.trim() : o.label}</span>
          </button>
        ),
      )}
    </div>
  );
}

/** Loi nhan cuoi bai va ky ten: nam cuoi buoc Cau chuyen (hoac buoc Loi bai hat). */
function Dedication({a, set}: {a: Answers; set: (v: Partial<Answers>) => void}) {
  return (
    <div className="sub-block">
      <h2 className="q2">Bạn muốn nói điều gì ở cuối bài? <small>Không bắt buộc</small></h2>
      <div className="field wide">
        <textarea className="short" aria-label="Lời nhắn cuối bài" maxLength={300} value={a.dedication} onChange={e => set({dedication: e.target.value})} />
        <label htmlFor="f_sender">Ký tên</label>
        <input id="f_sender" value={a.sender} onChange={e => set({sender: e.target.value})} />
      </div>
    </div>
  );
}

/** Lam ro quan he va chon cap xung ho (mockup mockups/xung-ho.html). */
function AddressBox({a, onChange}: {a: Answers; onChange: (v: Partial<Answers>) => void}) {
  const {steps, pairs} = walkAddress(a.rel, a.relPath);
  const you = a.you ?? '';
  const me = a.me ?? '';
  const [isCustom, setIsCustom] = useState(() => !!pairs && !!you && !pairs.some(([y, m]) => y === you && m === me));
  const isOk = !!you && !addressError(a);
  return (
    <div className="xh">
      {steps.map((s, i) => (
        <div key={s.asks}>
          <p className="group-label">{ASK_LABEL[s.asks]}</p>
          <Chips
            label={ASK_LABEL[s.asks]}
            options={s.options.map(o => ({value: o, label: o}))}
            value={s.value ?? ''}
            onPick={v => {
              setIsCustom(false);
              onChange(pickAddress(a.rel, [...(a.relPath ?? []).slice(0, i), v]));
            }}
          />
        </div>
      ))}
      {pairs && (
        <>
          <p className="group-label">Trong bài hát, xưng hô thế nào?</p>
          <div className="chips" role="group" aria-label="Cách xưng hô">
            {pairs.map(([y, m, note]) => {
              const isOn = !isCustom && y === you && m === me;
              return (
                <button type="button" key={`${y}-${m}`} className={isOn ? 'chip on' : 'chip'} aria-pressed={isOn} onClick={() => { setIsCustom(false); onChange({you: y, me: m}); }}>
                  <span>{y === m ? `xưng “${m}”` : `gọi “${y}”, xưng “${m}”`}{note && <small>{note}</small>}</span>
                </button>
              );
            })}
            <button type="button" className={isCustom ? 'chip on' : 'chip'} aria-pressed={isCustom} onClick={() => { if (!isCustom) onChange({you: '', me: ''}); setIsCustom(true); }}>
              <span>✎ Tự ghi</span>
            </button>
          </div>
          {isCustom && (
            <div className="xh-own">
              <label>Gọi người ấy là<input value={you} maxLength={20} placeholder="em, bé, chú…" autoComplete="off" onChange={e => onChange({you: e.target.value})} /></label>
              <label>Người hát xưng là<input value={me} maxLength={20} placeholder="anh, chị, tớ…" autoComplete="off" onChange={e => onChange({me: e.target.value})} /></label>
            </div>
          )}
          <p className={isOk ? 'echo on' : 'echo'} aria-live="polite">♪ {isOk ? `“${greeting(a)}”` : '…'}</p>
        </>
      )}
    </div>
  );
}

/** Cau nghe thu: "Em ơi, hôm nay anh hát cho em nghe". Co ten thi goi bang ten. */
function greeting(a: Answers, name = '') {
  const [you, me] = addressOf(a);
  if (you === me) return `${name ? `${name} ơi, h` : 'H'}ôm nay ${me} hát cho chính ${me} nghe`;
  return `${name || you[0].toUpperCase() + you.slice(1)} ơi, hôm nay ${me} hát cho ${you} nghe`;
}

function Sparks({items, onAdd}: {items: string[]; onAdd: (text: string) => void}) {
  return (
    <div className="sparks">
      {items.map(t => <button type="button" key={t} onClick={() => onAdd(t)}>{t}</button>)}
    </div>
  );
}

export function Wizard({initial, user, ids, onUser, onSwitch, onSubmit, isSubmitting, submitError, onHome, onAlbum}: {
  initial: Answers;
  /** Tai khoan dang nhap; buoc cuoi bat xac minh email (= dang nhap) truoc khi tao bai */
  user: User | null | undefined;
  /** Bai da tao tren trinh duyet nay (gom vao tai khoan khi xac minh) */
  ids: string[];
  onUser: (u: User) => void;
  /** Dang xuat, o lai trang de xac minh email khac */
  onSwitch: () => void;
  onSubmit: (a: Answers, turnstile: string) => void;
  isSubmitting: boolean;
  submitError: string | null;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const [step, setStep] = useState(1);
  const [a, setA] = useState<Answers>(() => (initial.rel && !initial.you ? {...initial, ...pickAddress(initial.rel, initial.relPath)} : initial));
  const cardRef = useRef<HTMLDivElement>(null);
  const human = useRef<TurnstileHandle>(null);
  const qualRef = useRef<HTMLTextAreaElement>(null);
  const memRef = useRef<HTMLTextAreaElement>(null);

  const patch = (v: Partial<Answers>) => setA(prev => ({...prev, ...v}));
  const set = <K extends keyof Answers>(k: K) => (v: Answers[K]) => setA(prev => ({...prev, [k]: v}));

  const isOwn = a.lyricsMode === 'own';
  const steps = isOwn ? STEPS_OWN : STEPS_WRITE;
  const TOTAL = steps.length;
  const key = steps[step - 1];
  const name = a.name.trim();
  const memLen = a.memories.trim().length;
  const own = checkOwnLyrics(a.ownLyrics ?? '');
  const isValid = (n: number) => {
    const k = steps[n - 1];
    if (k === 'who') return !!a.rel && !!a.you && !addressError(a) && name.length >= 2 && !!a.occ;
    if (k === 'music') return !!a.genre && !!a.voice;
    if (k === 'story') return memLen >= MIN_MEMORY;
    if (k === 'own') return !own.error && !!a.ownRights;
    if (k === 'send') return !!user;
    return true;
  };
  // Dang cho Cloudflare kiem tra chong bot xong (khach bam gui ngay khi vua toi buoc cuoi)
  const [isChecking, setIsChecking] = useState(false);
  const canNext = isValid(step) && !isSubmitting && !isChecking;

  // Sang buoc moi: cuon len dau va dua con tro vao o nhap dau tien (tru buoc dau: o nhap nam giua trang, va buoc cuoi)
  useEffect(() => {
    window.scrollTo({top: 0, behavior: 'smooth'});
    if (step === 1 || step === TOTAL) return;
    const t = window.setTimeout(() => cardRef.current?.querySelector<HTMLElement>('input, textarea')?.focus({preventScroll: true}), 50);
    return () => window.clearTimeout(t);
  }, [step]);

  const next = async () => {
    if (!canNext) return;
    if (step < TOTAL) {
      setStep(step + 1);
      return;
    }
    const bad = steps.findIndex((_, i) => !isValid(i + 1));
    if (bad >= 0) {
      setStep(bad + 1);
      return;
    }
    setIsChecking(true);
    const token = (await human.current?.take()) ?? '';
    setIsChecking(false);
    onSubmit({...a, email: user?.email ?? a.email}, token);
  };
  const back = () => (step === 1 ? onHome() : setStep(step - 1));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') next();
  };

  const addSpark = (k: 'qualities' | 'memories', ref: React.RefObject<HTMLTextAreaElement | null>) => (text: string) => {
    const cur = a[k].trim();
    set(k)(cur ? `${cur}${/[.,!?]$/.test(cur) ? ' ' : ', '}${text}` : text);
    ref.current?.focus();
  };

  // Cot tien trinh
  const lit = Math.round((step / TOTAL) * BAR_COUNT);
  const barClass = (kind: 'b' | 'r', i: number) => `${kind}${i < lit ? ' on' : ''}${kind === 'b' && i === lit - 1 ? ' now' : ''}`;
  const firstLine = own.sections[0]?.lines[0] ?? '';
  const values: Record<StepKey, string> = {
    who: [relLabel(a), name, occLabel(a)].filter(Boolean).join(' · '),
    music: a.genre ? `${GENRES[a.genre][0]}${a.voice ? ` · ${VOICES[a.voice]}` : ''}` : '',
    story: cut(a.memories.trim()) || cut(a.qualities.trim()),
    own: own.lines ? `${(a.ownTitle ?? '').trim() || cut(firstLine, 30)} · ${own.lines} câu` : '',
    send: a.email.trim(),
  };
  const quote = isOwn ? firstLine : (a.memories.trim() || a.qualities.trim()).split(/[.!?\n]/)[0].trim();
  const posterTags = [a.genre && GENRES[a.genre][0], a.voice && VOICES[a.voice], a.mood && MOODS[a.mood][0]].filter(Boolean) as string[];

  return (
    <StudioShell onHome={onHome} onBack={back} onAlbum={onAlbum}>
      <div className="wiz">
        <aside className="rail" aria-label="Tiến trình câu chuyện">
          <div className="rail-top">
            <div className="wave"><WaveMark width={74} height={57} barClass={barClass} /></div>
            <div>
              <p className="rail-k">Bước {step}/{TOTAL}</p>
              <p className="rail-p"><b>{CHAPTER[key][0]}</b> · {CHAPTER[key][1]}</p>
            </div>
          </div>
          <div className="rail-prog"><i style={{width: `${(step / TOTAL) * 100}%`}} /></div>
          <ol className="chapters">
            {steps.map((sk, i) => {
              const k = i + 1;
              const isDone = k < step;
              return (
                <li key={sk} className={isDone ? 'done' : k === step ? 'cur' : undefined} onClick={isDone ? () => setStep(k) : undefined}>
                  <span className="n">{isDone ? '✓' : k}</span>
                  <div>
                    <b>{CHAPTER[sk][0]}</b>
                    {k <= step && values[sk] && <small>{values[sk]}</small>}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="poster" aria-live="polite">
            <p className="pk">BẢN NHÁP THƯỚC PHIM</p>
            <h3>{isOwn && a.ownTitle?.trim() ? cut(a.ownTitle.trim(), 40) : name ? `Bài hát cho ${name}` : 'Một bài hát đang chờ được kể'}</h3>
            <p className="pfor">{[relLabel(a), occLabel(a)].filter(Boolean).join(' · ') || 'Chọn người nhận để bắt đầu'}</p>
            <div className="ptags">{posterTags.map(t => <span key={t}>{t}</span>)}</div>
            {quote && <blockquote>“{cut(quote, 90)}”</blockquote>}
            <div className="peq" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
          </div>
        </aside>

        <div className="qcard" ref={cardRef} onKeyDown={onKeyDown}>
          {key === 'who' && (
            <section className="step on">
              <p className="ch">BƯỚC 1 · NGƯỜI ẤY &amp; DỊP TẶNG</p>
              <h1 className="q">Bài hát này dành cho ai?</h1>
              <p className="sub">Mỗi bài hát bắt đầu từ một người: người mà chỉ cần nghĩ tới, bạn đã muốn mỉm cười.</p>
              <Chips label="Người nhận" variant="big" options={relOptions} value={a.rel} onPick={v => patch(pickAddress(v))} />
              {a.rel && <AddressBox key={a.rel} a={a} onChange={patch} />}
              <div className="sub-block">
                <h2 className="q2">Bạn vẫn gọi người ấy là gì?</h2>
                <p className="sub">Cái tên thân quen nhất sẽ vang lên trong điệp khúc, đúng như cách bạn vẫn gọi mỗi ngày.</p>
                <div className="namebox">
                  <input className="center bigin" aria-label="Tên gọi người nhận" value={a.name} onChange={e => set('name')(e.target.value)} maxLength={40} autoComplete="off" />
                  <p className={name ? 'echo on' : 'echo'} aria-live="polite">
                    ♪ <span>{name ? `“${greeting(a, name)}”` : '“… ơi, hôm nay mình hát cho nhau nghe”'}</span>
                  </p>
                </div>
              </div>
              <div className="sub-block">
                <h2 className="q2">Bài hát sẽ đến vào dịp nào?</h2>
                <p className="sub">Có những ngày đáng được nhớ bằng một giai điệu.</p>
                <OccChips a={a} onPick={set('occ')} onText={set('occText')} />
              </div>
            </section>
          )}

          {key === 'music' && (
            <section className="step on">
              <p className="ch">BƯỚC 2 · GIAI ĐIỆU</p>
              <h1 className="q">Câu chuyện của bạn nghe như thế nào?</h1>
              <p className="sub">Chọn chất nhạc và giọng hát, như chọn màu cho một kỷ niệm.</p>
              <p className="group-label">Thể loại</p>
              <Chips label="Thể loại" options={genreOptions} value={a.genre} onPick={set('genre')} />
              <p className="group-label">Giọng hát</p>
              <Chips label="Giọng hát" options={voiceOptions} value={a.voice} onPick={set('voice')} emoji={VOICE_EMOJI} />
              <details className="adv">
                <summary>Tinh chỉnh thêm · tempo, cảm xúc, thời kỳ, nhạc cụ</summary>
                <div className="field wide">
                  <label>Tempo</label>
                  <Chips label="Tempo" variant="mini-chips" options={tempoOptions} value={a.tempo} onPick={set('tempo')} />
                  <label>Cảm xúc</label>
                  <Chips label="Cảm xúc" variant="mini-chips" options={moodOptions} value={a.mood} onPick={set('mood')} />
                  <label>Thời kỳ âm nhạc</label>
                  <Chips label="Thời kỳ âm nhạc" variant="mini-chips" options={decadeOptions} value={a.decade} onPick={set('decade')} />
                  <label>Nhạc cụ chính</label>
                  <Chips label="Nhạc cụ chính" variant="mini-chips" options={instOptions} value={a.inst} onPick={set('inst')} />
                </div>
              </details>
            </section>
          )}

          {key === 'story' && (
            <section className="step on">
              <p className="ch">BƯỚC 3 · CÂU CHUYỆN CỦA BẠN</p>
              <h1 className="q">Kể cho chúng tôi một kỷ niệm.</h1>
              <p className="sub">Một chi tiết nhỏ, như chiếc xe đạp cũ hay bữa cơm chiều mưa, sẽ thành câu hát người ấy nhớ mãi.</p>
              <div className="field wide">
                <textarea ref={memRef} className="tall" aria-label="Kỷ niệm" maxLength={1500} value={a.memories} onChange={e => set('memories')(e.target.value)} />
                <div className="counter">
                  <span className={memLen && memLen < MIN_MEMORY ? 'warn' : undefined}>{memLen && memLen < MIN_MEMORY ? 'Kể thêm một chút nữa nhé' : ''}</span>
                  <span>{memLen} / {MIN_MEMORY} ký tự tối thiểu</span>
                </div>
              </div>
              <Sparks items={MEMORY_SPARKS} onAdd={addSpark('memories', memRef)} />
              <div className="sub-block">
                <h2 className="q2">Điều gì khiến người ấy thật đặc biệt? <small>Không bắt buộc</small></h2>
                <div className="field wide">
                  <textarea ref={qualRef} className="short" aria-label="Điều đặc biệt ở người ấy" maxLength={500} value={a.qualities} onChange={e => set('qualities')(e.target.value)} />
                </div>
                <Sparks items={QUALITY_SPARKS} onAdd={addSpark('qualities', qualRef)} />
              </div>
              <Dedication a={a} set={patch} />
            </section>
          )}

          {key === 'own' && (
            <section className="step on">
              <p className="ch">BƯỚC {step} · LỜI BÀI HÁT</p>
              <h1 className="q">Dán lời bài hát của bạn.</h1>
              <p className="sub">Solsong giữ nguyên từng chữ, chỉ chia đoạn để phổ nhạc. Bên phải là cách bài hát sẽ được hát.</p>
              <div className="field wide own-title">
                <label htmlFor="f_title">Tên bài hát <small>(không bắt buộc)</small></label>
                <input id="f_title" value={a.ownTitle ?? ''} maxLength={80} onChange={e => set('ownTitle')(e.target.value)} placeholder="Để trống: dùng câu đầu điệp khúc" />
              </div>
              <div className="own-grid">
                <div>
                  <textarea
                    aria-label="Lời bài hát"
                    value={a.ownLyrics ?? ''}
                    onChange={e => set('ownLyrics')(e.target.value)}
                    placeholder={'[Verse 1]\nCâu thứ nhất…\n\n[Điệp khúc]\n…'}
                  />
                  <p className="own-tip">Mẹo: ghi <code>[Điệp khúc]</code> hoặc <code>[Verse]</code> trên mỗi đoạn; không ghi thì chia theo dòng trống.</p>
                </div>
                <div className="own-prev" aria-live="polite">
                  <p className="ph">BẢN XEM TRƯỚC</p>
                  {own.sections.length ? (
                    own.sections.map((sec, i) => (
                      <div key={i}>
                        <div className={sec.kind === 'chorus' ? 'sec ch' : 'sec'}><span>{sec.name}</span><span>{sec.lines.length} câu</span></div>
                        {sec.lines.map((l, j) => <div key={j} className={l.split(/\s+/).length > OWN_LONG_WORDS ? 'ln long' : 'ln'}>{l}</div>)}
                      </div>
                    ))
                  ) : (
                    <p className="empty">Lời bạn dán sẽ hiện ở đây, chia theo từng đoạn.</p>
                  )}
                  {own.sections.length > 0 && (
                    <p className="own-stats">
                      <span><b>{own.sections.length}</b> đoạn</span>
                      <span><b>{own.lines}</b> câu</span>
                      <span><b>{own.chars.toLocaleString('vi-VN')}</b>/{OWN_MAX_CHARS.toLocaleString('vi-VN')} ký tự</span>
                    </p>
                  )}
                </div>
              </div>
              {own.chars > 0 && own.error && <p className="own-warn e">{own.error}</p>}
              {own.warning && <p className="own-warn w">{own.warning}</p>}
              <label className="rights">
                <input type="checkbox" checked={!!a.ownRights} onChange={e => set('ownRights')(e.target.checked)} />
                <span>Tôi là người viết lời này hoặc được phép sử dụng. Solsong không phổ nhạc cho lời bài hát của người khác khi chưa được phép.</span>
              </label>
              <Dedication a={a} set={patch} />
            </section>
          )}

          {key === 'send' && (
            <section className="step on">
              <p className="ch">BƯỚC {step} · TRAO GỬI</p>
              <h1 className="q">Vài phút nữa, câu chuyện sẽ thành bài hát.</h1>
              <p className="sub">{user ? 'Chúng tôi gửi link bài hát tới email này khi bản đầy đủ sẵn sàng.' : 'Xác minh email để nhận link bài hát và lưu bài vào tài khoản của bạn.'}</p>
              <div className="field">
                <label htmlFor="f_email">Email</label>
                <EmailVerify email={a.email} onEmail={set('email')} user={user} nameHint={a.sender} ids={ids} onVerified={onUser} onSwitch={onSwitch} />
                <label htmlFor="f_phone">Số Zalo <small>(không bắt buộc)</small></label>
                <input id="f_phone" type="tel" value={a.phone} onChange={e => set('phone')(e.target.value)} placeholder="09xx xxx xxx" autoComplete="tel" />
              </div>
              <ul className="promise">
                <li><b>🎧</b>Nghe thử miễn phí 2 bản</li>
                <li><b>✓</b>3 lần tạo nhạc</li>
              </ul>
              {user && <Turnstile ref={human} action="create-song" />}
              {submitError && <p className="err" role="alert">Chưa tạo được bài: {submitError}</p>}
            </section>
          )}

          <div className="nav">
            <button className="btn ghost" style={{visibility: step > 1 ? 'visible' : 'hidden'}} onClick={back}>← Quay lại</button>
            <button className="btn primary" id="nextBtn" disabled={!canNext} onClick={next}>
              {isSubmitting || isChecking ? 'Đang gửi…' : step === TOTAL ? '🎵 Nghe bài hát của tôi' : 'Tiếp theo →'}
            </button>
          </div>
          {key === 'send' && !user && <p className="nav-hint">Xác minh email để tiếp tục</p>}
          {step === 1 && (
            <p className="legal">
              Bằng việc tiếp tục, bạn đồng ý với <a href="/chinh-sach/dieu-kien-dich-vu" target="_blank" rel="noopener">Điều khoản</a> &amp; <a href="/chinh-sach/chinh-sach-bao-mat" target="_blank" rel="noopener">Chính sách bảo mật</a>. Lời, nhạc và hình được tạo với sự hỗ trợ của AI.
            </p>
          )}
        </div>
      </div>
    </StudioShell>
  );
}
