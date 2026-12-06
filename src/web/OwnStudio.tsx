// Man loi vao "Bạn đã có lời chưa?" va studio 4 buoc "Hát lời của bạn" (markup + CSS theo ref/solsongs-v3.2.html,
// CSS sinh vao v32studio.css, boc trong .v32s). Bo phan "Giọng của tôi" (thu giong): chi dung giong ca si mau cua Suno.
import {useMemo, useState, type KeyboardEvent} from 'react';
import {EMPTY_ANSWERS, type Answers} from '../shared/catalog';
import {checkOwnLyrics} from '../shared/ownLyrics';
import {
  autoKey, BPM_MAX, BPM_MIN, keyName, keyShort, NOTE, noteName, STUDIO_INSTS, STUDIO_MOODS, STUDIO_STYLES, STUDIO_VOICES,
  tonicFor, type Studio, type StudioMode,
} from '../shared/studio';
import {StudioShell, WaveMark} from './StudioShell';
import './v32studio.css';

const STEPS = ['Lời của bạn', 'Phong cách', 'Giọng & tone', 'Xem lại'];
const LINES = ['Những câu hát bạn đã viết', 'Chọn chất nhạc cho lời', 'Ai sẽ hát bài này', 'Sẵn sàng phổ nhạc'];
const MIN_LINES = 4;
const LONG_WORDS = 14;
const SOL_NOTE = ['Đô', 'Đô#', 'Rê', 'Rê#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];

const SAMPLE_TITLE = 'Ngày mưa của mẹ';
const SAMPLE_LY = `[Verse 1]
Ngày mưa, mẹ đạp xe đưa con đến lớp
Áo mưa trùm kín hai mẹ con
Con nghe mưa rơi trên vai mẹ gầy
Mà lòng con thấy ấm áp vô cùng

[Chorus]
Mẹ ơi, con vẫn nhớ bàn tay ấm
Hai chiếc áo mưa hong bên cửa sổ
Dù con đi xa bao nhiêu năm tháng
Bình yên là lúc con được ôm mẹ

[Verse 2]
Giờ con lớn, phố đông người qua
Mỗi chiều mưa con lại nhớ nhà
Nhớ bữa cơm canh chua mẹ nấu
Nhớ tiếng mẹ gọi con về

[Chorus]
Mẹ ơi, con vẫn nhớ bàn tay ấm
Hai chiếc áo mưa hong bên cửa sổ
Dù con đi xa bao nhiêu năm tháng
Bình yên là lúc con được ôm mẹ`;

const tsec = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

// ── Man loi vao ─────────────────────────────────────────────────────────────
export function Entry({onOwn, onWrite, onHome, onAlbum}: {onOwn: () => void; onWrite: () => void; onHome: () => void; onAlbum: () => void}) {
  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum} onBack={onHome}>
      <main className="v32s">
        <section>
          <p className="eyebrow">BẮT ĐẦU BÀI HÁT</p>
          <h1>
            Bạn đã có lời bài hát
            <br />
            <em>chưa?</em>
          </h1>
          <p className="lead">
            Nếu đã có sẵn lời — bài thơ, đoạn nhật ký, bài hát bạn tự viết — Sol Songs phổ nhạc và hát lên bằng giọng ca sĩ mẫu. Nếu chưa, hãy
            kể câu chuyện, Sol Songs sẽ viết lời giúp bạn.
          </p>
          <div className="entry">
            <button className="door a" type="button" onClick={onOwn}>
              <span className="pill">MỚI</span>
              <span className="k">TÔI ĐÃ CÓ LỜI</span>
              <h2>Hát lời của bạn</h2>
              <p>Tải lời lên, chọn phong cách, giọng hát và tone. Sol Songs phổ nhạc và hát lời của bạn thành bài hát trọn vẹn.</p>
              <ul>
                <li>Dán lời hoặc tải tệp .txt, .docx, .lrc</li>
                <li>12 phong cách · 6 giọng ca sĩ mẫu · chọn tone</li>
                <li>Nghe thử miễn phí 2 bản</li>
              </ul>
              <span className="go">Bắt đầu với lời của tôi →</span>
              <WaveMark width={260} height={200} className="lmark deco" />
            </button>
            <button className="door b" type="button" onClick={onWrite}>
              <span className="k">TÔI CHƯA CÓ LỜI</span>
              <h2>Kể câu chuyện, Sol Songs viết lời</h2>
              <p>Trả lời 8 chương ngắn về người ấy và kỷ niệm của hai người. Sol Songs viết lời có tên người nhận trong điệp khúc, rồi phổ nhạc.</p>
              <ul>
                <li>Khoảng 2 phút</li>
                <li>Nghe thử miễn phí 2 bản</li>
                <li>Sửa miễn phí đến khi ưng</li>
              </ul>
              <span className="go">Kể câu chuyện của tôi →</span>
            </button>
          </div>
          <div className="how">
            <div><i>01</i><b>Lời của bạn</b><span>Dán hoặc tải tệp lời bài hát</span></div>
            <div><i>02</i><b>Phong cách</b><span>Chất nhạc, tempo, nhạc cụ</span></div>
            <div><i>03</i><b>Giọng & tone</b><span>Chọn giọng ca sĩ mẫu và tone</span></div>
            <div><i>04</i><b>Nghe & trao tặng</b><span>Nghe thử, mở khoá, gửi link</span></div>
          </div>
        </section>
      </main>
    </StudioShell>
  );
}

// ── Doc tep loi ─────────────────────────────────────────────────────────────
/** Doc word/document.xml trong .docx (zip) bang DecompressionStream, khong can thu vien. */
async function readDocx(file: File): Promise<string> {
  const u = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(u.buffer);
  let e = u.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Tệp .docx không hợp lệ');
  let p = dv.getUint32(e + 16, true);
  const n = dv.getUint16(e + 10, true);
  const td = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true);
    const cs = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true);
    const xl = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    const lh = dv.getUint32(p + 42, true);
    const name = td.decode(u.subarray(p + 46, p + 46 + nl));
    if (name === 'word/document.xml') {
      const off = lh + 30 + dv.getUint16(lh + 26, true) + dv.getUint16(lh + 28, true);
      const data = u.slice(off, off + cs);
      const xml =
        method === 0
          ? td.decode(data)
          : td.decode(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      const ent = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
      return xml
        .split(/<\/w:p>/)
        .map(par =>
          [...par.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:br\/>|<w:tab\/>/g)]
            .map(m => (m[1] != null ? ent(m[1]) : m[0] === '<w:tab/>' ? ' ' : '\n'))
            .join(''),
        )
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    p += 46 + nl + xl + cl;
  }
  throw new Error('Không tìm thấy nội dung trong tệp .docx');
}

const normL = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Gan nhan doan: khoi lap lai (hoac giong >60%) la dieu khuc, khoi ngan cuoi bai la Outro. */
function autoTag(text: string): string {
  const blocks = text
    .replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map(b => b.split('\n').map(x => x.trim()).filter(x => x && !/^\[.*\]$/.test(x)))
    .filter(b => b.length);
  const keyOf = (b: string[]) => normL(b.join(' '));
  const cnt = new Map<string, number>();
  blocks.forEach(b => cnt.set(keyOf(b), (cnt.get(keyOf(b)) ?? 0) + 1));
  let chorusKey = [...cnt].find(([, c]) => c > 1)?.[0];
  if (!chorusKey && blocks.length >= 3) {
    const sim = (a: string, b: string) => {
      const A = new Set(a.split(' '));
      const B = b.split(' ');
      return B.filter(x => A.has(x)).length / Math.max(1, B.length);
    };
    let best = 0;
    blocks.forEach((b, i) =>
      blocks.forEach((c, j) => {
        if (i < j) {
          const s = sim(keyOf(b), keyOf(c));
          if (s > best && s > 0.6) {
            best = s;
            chorusKey = keyOf(b);
          }
        }
      }),
    );
  }
  let v = 0;
  return blocks
    .map((b, i) => {
      const isC = chorusKey && keyOf(b) === chorusKey;
      const name = isC ? 'Chorus' : i === blocks.length - 1 && b.length <= 2 && blocks.length > 2 ? 'Outro' : `Verse ${++v}`;
      return `[${name}]\n${b.join('\n')}`;
    })
    .join('\n\n');
}

// ── Studio 4 buoc ───────────────────────────────────────────────────────────
type St = {
  title: string;
  lyrics: string;
  style: string | null;
  mood: string;
  inst: string | null;
  bpm: number;
  voice: string | null;
  keyAuto: boolean;
  keyPc: number;
  mode: StudioMode;
  email: string;
};

function fromAnswers(a: Answers | undefined, email: string): St {
  const s = a?.studio;
  return {
    title: a?.ownTitle ?? '',
    lyrics: a?.ownLyrics ?? '',
    style: s?.style ?? null,
    mood: s?.mood ?? 'cam_dong',
    inst: s?.inst ?? null,
    bpm: s?.bpm ?? 76,
    voice: s?.voice ?? null,
    keyAuto: s?.keyAuto ?? true,
    keyPc: s?.key ?? 0,
    mode: s?.mode ?? 'major',
    email: a?.email || email,
  };
}

export function OwnStudio({initial, email, needPass = false, passcode: initialPass = '', onSubmit, isSubmitting, submitError, onEntry, onHome, onAlbum}: {
  /** Don cu (thu lai / sua): mo lai voi lua chon cu. */
  initial?: Answers;
  email: string;
  /** Chua dang nhap va server tat bat buoc dang nhap: hoi ma truy cap PoC o buoc 4. */
  needPass?: boolean;
  passcode?: string;
  onSubmit: (a: Answers, passcode: string) => void;
  isSubmitting: boolean;
  submitError: string | null;
  /** Quay ve man loi vao. */
  onEntry: () => void;
  onHome: () => void;
  onAlbum: () => void;
}) {
  const [st, setSt] = useState<St>(() => fromAnswers(initial, email));
  const [step, setStep] = useState(1);
  const [fileMsg, setFileMsg] = useState<string | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [pass, setPass] = useState(initialPass);
  const up = (p: Partial<St>) => setSt(s => ({...s, ...p}));

  const ly = useMemo(() => {
    const c = checkOwnLyrics(st.lyrics, MIN_LINES);
    const lines = c.sections.flatMap(s => s.lines);
    const words = lines.map(l => l.split(/\s+/).length);
    const avg = words.length ? words.reduce((a, b) => a + b, 0) / words.length : 0;
    const est = (lines.length * Math.max(4, Math.ceil(avg / 2) + 1) * 60) / st.bpm + (16 * 60) / st.bpm;
    return {...c, avg, est, long: words.filter(x => x > LONG_WORDS).length, hasChorus: c.sections.some(s => s.kind === 'chorus')};
  }, [st.lyrics, st.bpm]);

  const style = st.style ? STUDIO_STYLES[st.style] : null;
  const voice = st.voice ? STUDIO_VOICES[st.voice] : null;
  const key = voice ? {pc: st.keyAuto ? autoKey(voice, st.mode) : st.keyPc, mode: st.mode} : null;
  const tonic = voice && key ? tonicFor(voice, key.pc) : 0;

  const valid = (n: number) =>
    n === 1 ? !!st.title.trim() && !ly.error : n === 2 ? !!st.style : n === 3 ? !!st.voice : n === 4 ? isEmail(st.email) && (!needPass || !!pass.trim()) : true;
  const summary = (n: number) =>
    [
      ly.lines ? `${ly.lines} câu · ${ly.sections.length} đoạn` : '',
      style ? `${style[0]} · ${st.bpm} BPM` : '',
      voice ? `${voice.name}${key ? ` · ${keyShort(key.pc, key.mode)}` : ''}` : '',
      st.email.trim(),
    ][n - 1];

  const go = (n: number) => {
    setStep(n);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const back = () => (step > 1 ? go(step - 1) : onEntry());

  const pickStyle = (k: string) => {
    const s = STUDIO_STYLES[k];
    up({style: k, bpm: s[1], inst: s[3], ...(st.keyAuto ? {mode: s[2]} : {})});
  };

  const loadFile = async (f: File | undefined) => {
    if (!f) return;
    setFileMsg(f.name);
    try {
      let t = /\.docx$/i.test(f.name) ? await readDocx(f) : await f.text();
      if (!t.trim()) throw new Error('Tệp không có chữ');
      let title = st.title;
      // Dong dau ngan (ten bai) thi tach ra lam tieu de
      const ls = t.trim().split('\n');
      const f0 = ls[0].trim();
      if (
        !title.trim() && ls.length > 4 && f0.split(/\s+/).length <= 6 && !/^\[/.test(f0) &&
        (ls[1].trim() === '' || f0 === f0.toUpperCase() || /^(tên bài|bài hát|title)/i.test(f0) || /\.docx$/i.test(f.name))
      ) {
        title = f0.replace(/^(tên bài|bài hát|title)\s*[:-]\s*/i, '').slice(0, 70);
        t = ls.slice(1).join('\n');
      }
      if (!title.trim()) title = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 70);
      // Bo moc thoi gian cua .lrc
      t = t.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();
      up({title, lyrics: /\[.+\]/.test(t) ? t : autoTag(t)});
      setFileMsg(`${f.name} · đã đọc ${t.split('\n').filter(Boolean).length} dòng`);
    } catch (e) {
      setFileMsg(`Không đọc được: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const submit = () => {
    if (!style || !voice || !key || !st.inst) return;
    const studio: Studio = {style: st.style!, mood: st.mood, bpm: st.bpm, inst: st.inst, voice: st.voice!, key: key.pc, mode: key.mode, keyAuto: st.keyAuto};
    onSubmit({
      ...EMPTY_ANSWERS,
      lyricsMode: 'own',
      ownTitle: st.title.trim(),
      ownLyrics: st.lyrics.trim(),
      ownRights: true,
      email: st.email.trim(),
      studio,
    }, pass.trim());
  };

  const next = () => {
    if (!valid(step)) return;
    if (step < 4) go(step + 1);
    else submit();
  };

  const onVoiceKey = (e: KeyboardEvent, k: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      up({voice: k});
    }
  };

  const lit = Math.round((step / 4) * 11);
  const tags = [style?.[0], STUDIO_MOODS[st.mood], style && `${st.bpm} BPM`, voice?.name, key && keyName(key.pc, key.mode)].filter(Boolean) as string[];

  return (
    <StudioShell onHome={onHome} onAlbum={onAlbum} onBack={back}>
      <main className="v32s">
        <section>
          <div className="wiz">
            <aside className="rail" aria-label="Tiến trình">
              <div className="rail-top">
                <div className="wave">
                  <WaveMark width={74} height={57} barClass={(kind, i) => (i < lit ? `${kind} on` : kind)} />
                </div>
                <div>
                  <p className="rail-k">Bước {step}/4</p>
                  <p className="rail-p">
                    <b style={{color: '#fff', fontStyle: 'normal'}}>{STEPS[step - 1]}</b> — {LINES[step - 1]}
                  </p>
                </div>
              </div>
              <div className="prog">
                <i style={{width: `${step * 25}%`}} />
              </div>
              <ol className="chapters">
                {STEPS.map((t, i) => {
                  const k = i + 1;
                  const v = summary(k);
                  return (
                    <li key={t} className={k < step ? 'done' : k === step ? 'cur' : undefined} onClick={() => k < step && go(k)}>
                      <span className="n">{k < step ? '✓' : k}</span>
                      <div>
                        <b>{t}</b>
                        {k <= step && v && <small>{v}</small>}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <div className="poster">
                <p className="pk">BẢN NHÁP BÀI HÁT</p>
                <h3>{st.title.trim() || 'Bài hát chưa có tên'}</h3>
                <p>{ly.lines ? `${ly.lines} câu · ${ly.sections.length} đoạn · ≈ ${tsec(ly.est)}` : 'Dán lời để bắt đầu'}</p>
                <div className="ptags">
                  {tags.map(t => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
              </div>
            </aside>

            <div className="qcard">
              {step === 1 && (
                <section className="step on">
                  <p className="ch">BƯỚC 1 · LỜI CỦA BẠN</p>
                  <h2 className="q">Những câu hát bạn đã viết.</h2>
                  <p className="sub">
                    Dán lời vào đây hoặc tải tệp lên. Đánh dấu đoạn bằng <b>[Verse]</b>, <b>[Chorus]</b>… nếu bạn muốn — chưa có thì Sol Songs tự nhận
                    ra điệp khúc.
                  </p>
                  <div
                    className={isOver ? 'drop over' : 'drop'}
                    onDragEnter={() => setIsOver(true)}
                    onDragOver={() => setIsOver(true)}
                    onDragLeave={() => setIsOver(false)}
                    onDrop={() => setIsOver(false)}
                  >
                    <input
                      type="file"
                      accept=".txt,.lrc,.md,.docx,text/plain"
                      aria-label="Tải tệp lời bài hát"
                      onChange={e => {
                        void loadFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <span className="ic">⤒</span>
                    <div>
                      <b>Tải tệp lời bài hát</b>
                      <br />
                      <span>{fileMsg ?? '.txt · .docx · .lrc — hoặc kéo thả vào đây'}</span>
                    </div>
                  </div>
                  <label className="lbl" htmlFor="os_title">Tên bài hát</label>
                  <input id="os_title" maxLength={70} placeholder="Ví dụ: Ngày mưa của mẹ" value={st.title} onChange={e => up({title: e.target.value})} />
                  <label className="lbl" htmlFor="os_lyrics">Lời bài hát</label>
                  <textarea
                    id="os_lyrics"
                    value={st.lyrics}
                    onChange={e => up({lyrics: e.target.value})}
                    placeholder={'[Verse]\nNgày mưa, mẹ đạp xe đưa con đến lớp\nHai chiếc áo mưa hong bên cửa sổ\n\n[Chorus]\nMẹ ơi, con vẫn nhớ bàn tay ấm…'}
                  />
                  <div className="row" style={{marginTop: 10}}>
                    <button className="btn ghost sm" type="button" onClick={() => st.lyrics.trim() && up({lyrics: autoTag(st.lyrics)})}>
                      ✦ Tự nhận đoạn & điệp khúc
                    </button>
                    <button className="btn ghost sm" type="button" onClick={() => up({title: SAMPLE_TITLE, lyrics: SAMPLE_LY})}>
                      Dùng lời mẫu
                    </button>
                  </div>
                  {ly.lines > 0 && (
                    <div className="stats">
                      <span>{ly.lines} câu</span>
                      <span>{ly.sections.length} đoạn</span>
                      <span>~{ly.avg.toFixed(1)} chữ/câu</span>
                      <span>{ly.hasChorus ? '✓ Có điệp khúc' : 'Chưa nhận ra điệp khúc'}</span>
                      <span>≈ {tsec(ly.est)} khi hát</span>
                      {ly.long > 0 && <span className="w">{ly.long} câu dài hơn {LONG_WORDS} chữ — nên ngắt đôi để dễ hát</span>}
                      {ly.error && <span className="w">{ly.lines < MIN_LINES ? `Cần ít nhất ${MIN_LINES} câu` : ly.error}</span>}
                    </div>
                  )}
                </section>
              )}

              {step === 2 && (
                <section className="step on">
                  <p className="ch">BƯỚC 2 · PHONG CÁCH</p>
                  <h2 className="q">Lời ấy nên được hát theo chất nhạc nào?</h2>
                  <p className="sub">Chọn một phong cách — nhịp và nhạc cụ sẽ được gợi ý theo, bạn chỉnh lại nếu muốn.</p>
                  <span className="lbl">Thể loại</span>
                  <div className="chips">
                    {Object.entries(STUDIO_STYLES).map(([k, s]) => (
                      <button key={k} className={st.style === k ? 'chip on' : 'chip'} type="button" onClick={() => pickStyle(k)}>
                        {s[0]}
                      </button>
                    ))}
                  </div>
                  <span className="lbl">Cảm xúc</span>
                  <div className="chips">
                    {Object.entries(STUDIO_MOODS).map(([k, m]) => (
                      <button key={k} className={st.mood === k ? 'chip on' : 'chip'} type="button" onClick={() => up({mood: k})}>
                        {m}
                      </button>
                    ))}
                  </div>
                  <div className="grid2">
                    <div>
                      <span className="lbl">Tempo</span>
                      <div className="range">
                        <input type="range" min={BPM_MIN} max={BPM_MAX} step={2} value={st.bpm} aria-label="Tempo" onChange={e => up({bpm: +e.target.value})} />
                        <b>{st.bpm} BPM</b>
                      </div>
                    </div>
                    <div>
                      <span className="lbl">Nhạc cụ chính</span>
                      <div className="chips">
                        {Object.entries(STUDIO_INSTS).map(([k, label]) => (
                          <button key={k} className={st.inst === k ? 'chip on' : 'chip'} type="button" onClick={() => up({inst: k})}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {step === 3 && (
                <section className="step on">
                  <p className="ch">BƯỚC 3 · GIỌNG HÁT & TONE</p>
                  <h2 className="q">Ai sẽ hát bài này?</h2>
                  <p className="sub">Chọn một giọng ca sĩ mẫu. Sol Songs gợi ý tone vừa với quãng giọng đó, bạn có thể chọn lại.</p>
                  <div className="voices">
                    {Object.entries(STUDIO_VOICES).map(([k, v]) => (
                      <div
                        key={k}
                        className={st.voice === k ? 'voice on' : 'voice'}
                        role="button"
                        tabIndex={0}
                        aria-pressed={st.voice === k}
                        onClick={() => up({voice: k})}
                        onKeyDown={e => onVoiceKey(e, k)}
                      >
                        <b>{v.name}</b>
                        <small>
                          {v.desc} · {noteName(v.lo)}–{noteName(v.hi)}
                        </small>
                      </div>
                    ))}
                  </div>
                  <span className="lbl">Tone (giọng gốc của bài)</span>
                  <div className="row" style={{marginBottom: 8}}>
                    <button className={st.keyAuto ? 'chip on' : 'chip'} type="button" onClick={() => up({keyAuto: true})}>
                      ✦ Tự chọn theo giọng hát
                    </button>
                    <div className="seg" style={{margin: 0}}>
                      <button className={st.mode === 'major' ? 'on' : undefined} type="button" onClick={() => up({mode: 'major'})}>
                        Trưởng
                      </button>
                      <button className={st.mode === 'minor' ? 'on' : undefined} type="button" onClick={() => up({mode: 'minor'})}>
                        Thứ
                      </button>
                    </div>
                  </div>
                  <div className="keys">
                    {NOTE.map((n, i) => (
                      <button
                        key={n}
                        className={!st.keyAuto && st.keyPc === i ? 'chip on' : 'chip'}
                        type="button"
                        title={SOL_NOTE[i]}
                        onClick={() => up({keyAuto: false, keyPc: i})}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  <p className="note">
                    {voice && key
                      ? `${st.keyAuto ? 'Gợi ý' : 'Đã chọn'}: ${keyName(key.pc, key.mode)} — giai điệu nằm trong quãng ${noteName(Math.max(voice.lo, tonic - 3))}–${noteName(Math.min(voice.hi, tonic + 12))}, vừa với giọng ${voice.name}.`
                      : 'Chọn giọng hát để Sol Songs gợi ý tone phù hợp.'}
                  </p>
                </section>
              )}

              {step === 4 && style && voice && key && (
                <section className="step on">
                  <p className="ch">BƯỚC 4 · XEM LẠI</p>
                  <h2 className="q">Sẵn sàng để lời của bạn thành bài hát.</h2>
                  <p className="sub">Kiểm tra lại một lượt. Bạn có thể quay về bất kỳ bước nào ở cột bên trái.</p>
                  <div className="sum">
                    {[
                      ['Tên bài', st.title.trim()],
                      ['Lời', `${ly.lines} câu · ${ly.sections.map(s => s.name).join(' · ')}`],
                      ['Phong cách', `${style[0]} · ${STUDIO_MOODS[st.mood]} · ${st.bpm} BPM`],
                      ['Nhạc cụ', st.inst ? STUDIO_INSTS[st.inst] : '—'],
                      ['Giọng hát', voice.name],
                      ['Tone', keyName(key.pc, key.mode)],
                    ].map(([a, b]) => (
                      <div key={a}>
                        <small>{a}</small>
                        <b>{b}</b>
                      </div>
                    ))}
                  </div>
                  <label className="lbl" htmlFor="os_email">Email nhận link bài hát</label>
                  <input id="os_email" type="email" placeholder="ban@email.com" autoComplete="email" value={st.email} onChange={e => up({email: e.target.value})} />
                  {needPass && (
                    <>
                      <label className="lbl" htmlFor="os_pass">Mã truy cập</label>
                      <input id="os_pass" value={pass} onChange={e => setPass(e.target.value)} autoComplete="off" />
                    </>
                  )}
                  <p className="note">Nghe thử miễn phí trước khi thanh toán · Sửa miễn phí · Hoàn tiền nếu chưa ưng.</p>
                  {submitError && <p className="note" style={{color: 'var(--bad)'}}>{submitError}</p>}
                </section>
              )}

              <div className="navb">
                <button className="btn ghost" type="button" onClick={back}>
                  ← Quay lại
                </button>
                <button className="btn primary" type="button" disabled={!valid(step) || isSubmitting} onClick={next}>
                  {step === 4 ? (isSubmitting ? 'Đang gửi…' : '🎵 Phổ nhạc lời của tôi') : 'Tiếp theo →'}
                </button>
              </div>
              <p className="legal">
                Bằng việc tiếp tục, bạn xác nhận có quyền sử dụng lời bài hát đã tải lên và đồng ý với Điều khoản &amp; Chính sách bảo mật của Sol Songs.
              </p>
            </div>
          </div>
        </section>
      </main>
    </StudioShell>
  );
}
