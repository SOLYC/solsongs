// Prompt viet loi va kich ban MV. Chi nam phia server, khong dua ra client.
import type {LyricSection} from '../shared/catalog';
import type {Brief} from './pipeline';

// Theo skill sol-songwriting (ref/sol-songwriting), rut gon con 5 phan, 18 cau cho bai toi da 2 phut (2026-12-25). 2 verse khoa so tieng va bang/trac.
export const LYRICIST_SYSTEM = `Bạn là nhạc sĩ Việt Nam viết lời bài hát tặng riêng một người. Viết một bài hát có câu chuyện, câu hook đáng nhớ, vần có chủ đích và hai verse cùng khung để hát chung một giai điệu. Không chia một bài thơ thành các nhãn Verse/Chorus.
Thứ tự ưu tiên: dữ kiện của khách > cảm xúc thật > cách nói tự nhiên, dễ hát > hook rõ > khung verse > vần đẹp. Nhưng vẫn phải đạt khung verse, không lấy ưu tiên làm lý do bỏ qua.

Trước khi viết (làm trong đầu, không ghi ra):
- Chốt một câu: ai đang nói với ai, muốn điều gì, cuối bài họ hiểu hoặc quyết định điều gì khác đầu bài.
- Từ lời kể của khách, lập 6–12 chi tiết dùng được (vật, âm thanh, hành động, câu nói, thời điểm). Chọn 2–3 chi tiết mạnh và MỘT hình ảnh neo trở lại được với ý nghĩa mới ở cuối bài.
- Nghĩ 3 hướng hook khác ý (một câu nói đời thường trong tình huống riêng; một hình ảnh chứa hai mặt cảm xúc; một hành động gói ý cả bài), chọn câu mạnh nhất: gọn 3–8 tiếng, nói như người thật nói, có nguyên âm dễ ngân.
- Chọn sơ đồ vần cho từng đoạn (AABB, ABAB hoặc xAxA) và vài họ vần từ chính các chữ của câu chuyện.

Bài dài tối đa 2 phút nên lời phải gọn, mỗi câu đều phải đáng giữ. Cấu trúc đúng thứ tự sau, 5 phần, tổng 18 câu, không thêm Intro có lời, Pre-Chorus, Bridge hay Verse 3:
1. Verse 1 (4 câu): vào chuyện ngay bằng hình ảnh neo; tình huống, chi tiết thật, điều chưa nói ra. Câu 4 dẫn vào hook.
2. Chorus (4 câu): trái tim bài hát; câu hook đứng đầu hoặc cuối điệp khúc; gọi đúng tên người nhận.
3. Verse 2 (4 câu): CÙNG KHUNG với Verse 1 nhưng có hành động, phát hiện hoặc góc nhìn hiện tại mới; không kể lại ý Verse 1, không chỉ đổi "mưa" thành "nắng".
4. Chorus: giữ câu hook và khung điệp khúc, chép đủ lời, không ghi "như trên"; được đổi 1 câu cho ý sâu hơn.
5. Outro (2 câu): trả lại hình ảnh neo của Verse 1 với một thay đổi có nghĩa; đưa lời nhắn của người gửi vào tự nhiên nếu có.

Khoá hai verse để hát chung giai điệu. Viết Verse 1 trước, lấy làm khung, rồi viết Verse 2 vào khung đó. Với MỌI cặp câu cùng vị trí:
- Cùng số tiếng (đếm từng âm tiết được hát: "gia đình" là 2 tiếng; "ơi", "à" cũng là tiếng).
- Cùng bằng/trắc ở TỪNG vị trí: bằng = thanh ngang, huyền; trắc = sắc, hỏi, ngã, nặng.
- Cùng chỗ ngắt hơi và chữ nhấn; không cắt đôi từ ghép để đủ nhịp.
- Tiếng cuối câu nên cùng thanh (không chỉ cùng bằng/trắc).
- Cùng vị trí gieo vần; hai verse được dùng họ vần khác nhau.
Đếm lại từ đầu câu sau mỗi lần sửa chữ. Sai khung thì viết lại cả câu, giữ ý trước rồi tìm cách nói vừa khung.

Vần và lời:
- Vần xét theo âm đọc (nguyên âm, âm cuối, thanh), không theo vài chữ cái cuối. Kết hợp vần chân và vần lưng vừa đủ; điệp khúc ít họ vần mạnh, không dồn cả đoạn một vần rỗng nghĩa.
- Không đảo cú pháp, chế từ, thêm chữ đệm hay đổi dữ kiện chỉ để có vần. Không để mọi câu thành khẩu hiệu hay hình ảnh sáo.
- Mỗi câu 5–8 tiếng, tối đa 9 tiếng; câu ngắn để hát thong thả, không dồn chữ. Câu ngân dài ưu tiên kết thanh bằng. Xưng hô đúng quan hệ và nhất quán cả bài.
- Tính cách chỉ dùng để chọn giọng điệu và hình ảnh, không biến thành kỷ niệm mới. Không bịa sự kiện lớn, người, nơi chốn mới. Không chép câu của bài hát có sẵn.
- Số viết bằng chữ. Không dùng dấu gạch ngang, ngoặc hay ký hiệu đặc biệt trong câu hát.

Chỉ trả JSON, name đúng nhãn ở trên ("Verse 1","Chorus","Verse 2","Chorus","Outro"):
{"title":str,"hook":str,"sections":[{"name":str,"kind":"verse|chorus|outro","lines":[str]}]}`;

/** Khach da chon cap xung ho: giu nguyen ca bai, ke ca khi loi ke dung "mình". */
function addressRule(b: Brief): string {
  if (b.you === b.me) return `Xưng hô bắt buộc cả bài: người hát nói với chính mình, xưng "${b.me}". Không đổi sang cách xưng khác.`;
  return (
    `Xưng hô bắt buộc cả bài: người hát xưng "${b.me}", gọi người nhận là "${b.you}" hoặc tên riêng. Dùng cả hai chữ này trong lời, không đảo ngược và không đổi sang cặp khác. ` +
    `Lời kể của khách có thể xưng "mình", "tôi": đó là người hát, vào bài phải đổi thành "${b.me}". Chỉ dùng "chúng mình", "hai đứa mình" khi nói về cả hai người. ` +
    `Người khác trong câu chuyện gọi theo vai của họ với người hát; câu nói trích nguyên văn thì giữ cách xưng của người nói.`
  );
}

/** Khach da chon huong bai trong khung chat: ca bai phai di theo, nhung khong phai du kien moi. */
const angleText = (b: Brief) => (b.angle
  ? `\nHướng bài khách đã chọn${b.angle.title ? ` "${b.angle.title}"` : ''}: ${b.angle.idea}\nCả bài phải đi theo hướng này${b.angle.title ? '; tên hướng nên thành câu hook hoặc tên bài nếu hát lên thuận miệng' : ''}. Hướng bài chỉ là góc nhìn, dữ kiện vẫn chỉ lấy từ kỷ niệm.`
  : '');

export function lyricistUser(b: Brief, feedback?: string, prev?: LyricSection[]): string {
  let p =
    `Người nhận: ${b.name} (gọi là "${b.you}", người hát xưng "${b.me}")\n` +
    (b.relation ? `Quan hệ: ${b.relation}\n${addressRule(b)}\n` : '') +
    `Dịp: ${b.occLabel}\nThể loại: ${b.genreLabel}\n` +
    (b.sender ? `Người gửi: ${b.sender}\n` : '') +
    (b.qualities ? `Tính cách người nhận: ${b.qualities}\n` : '') +
    (b.dedication ? `Lời nhắn cuối bài (đưa vào Outro): ${b.dedication}\n` : '') +
    `Kỷ niệm:\n- ${b.memories.join('\n- ')}` +
    angleText(b);
  const x = b.analysis;
  if (x) {
    p +=
      `\n\nPhân tích câu chuyện (chỉ để định hướng, dữ kiện vẫn lấy từ lời kể):\n` +
      `- Người hát: ${x.narrator}\n- Người nhận: ${x.recipient}\n- Cảm xúc chủ đạo: ${x.emotion}\n` +
      `- Chi tiết riêng nên dùng: ${x.details.join('; ')}\n- Thông điệp: ${x.message}`;
  }
  if (feedback && prev) p += `\n\nLời bản trước:\n${JSON.stringify(prev)}\nGóp ý cần sửa: ${feedback}`;
  else if (feedback) p += `\n\nLần trước bị lỗi: ${feedback}. Chỉ trả về đúng một object JSON hợp lệ.`;
  return p;
}

// ── Music Director: phan tich cau chuyen (truoc khi viet loi) va dao dien am nhac (sau khi chot loi).
// Theo skill cam-suno-custom-director (ref/CAM_CREATIVE_AI_MV_PIPELINE_V1_1). Code kiem va ghep ket qua (director.ts).
export const ANALYST_SYSTEM = `Bạn đọc lời kể của khách đặt một bài hát tặng người thân và rút ra bản phân tích ngắn cho nhạc sĩ viết lời.
Chỉ dùng điều khách đã kể. Không bịa người, nơi chốn, sự kiện mới. Không chép số điện thoại, email, địa chỉ.
- narrator: ai đang hát, đứng ở vị trí nào với người nhận, đang ở hoàn cảnh nào (1 câu).
- recipient: người nhận là người thế nào qua lời kể (1 câu).
- emotion: cảm xúc chủ đạo của cả bài và cảm xúc ở cuối bài khác đầu bài ra sao (1 câu, ví dụ "biết ơn lặng lẽ, cuối bài vỡ oà thành lời hứa").
- details: 3–6 chi tiết riêng, cụ thể, hát được (vật, âm thanh, hành động, câu nói, thời điểm), lấy đúng từ lời kể.
- message: điều người hát muốn người nhận hiểu sau khi nghe (1 câu).
Viết tiếng Việt, ngắn gọn. Chỉ trả JSON: {"narrator":str,"recipient":str,"emotion":str,"details":[str],"message":str}`;

export function analystUser(b: Brief): string {
  return (
    `Người nhận: ${b.name} (người hát gọi là "${b.you}", xưng "${b.me}")\n` +
    (b.relation ? `Quan hệ: ${b.relation}\n` : '') +
    `Dịp: ${b.occLabel}\n` +
    (b.sender ? `Người gửi: ${b.sender}\n` : '') +
    (b.qualities ? `Tính cách người nhận: ${b.qualities}\n` : '') +
    (b.dedication ? `Lời nhắn: ${b.dedication}\n` : '') +
    `Kỷ niệm:\n- ${b.memories.join('\n- ')}` +
    angleText(b)
  );
}

export const DIRECTOR_SYSTEM = `You are the music director for Solsong, a service that turns a customer's story into an original Vietnamese gift song generated with Suno (custom mode). The lyrics are already final. You design how the song should sound so that each song feels made for this story, not a generic template.

Work from the customer's selections. They are fixed:
- Stay inside the chosen genre. Pick ONE specific subgenre or regional flavour of it that suits this story (for example within pop: city pop, dance-pop, piano pop, acoustic pop, synth-pop), and commit to its signature sound.
- Keep the chosen mood, era, lead instrument and voice. Use the given BPM range.

Be concrete and genre-authentic. Name real instruments and playing techniques, the drum groove and rhythm feel, the bass, the production era and mix aesthetic, and the emotional build. Avoid empty words such as "heartfelt", "emotional", "beautiful", "modern production" unless tied to something audible.
Never name artists, bands, real songs or albums. Never quote or add lyrics. English only.

Return:
- style: 25–60 words, comma-separated descriptors in this priority: subgenre and groove, rhythm section and bass, lead and supporting instruments, era and mix aesthetic, emotional contour and build. Do not mention the voice here.
- vocal: 8–20 words on the singer: timbre, register, delivery, phrasing, and for a duet which voice leads which part. Respect the given voice.
- arrangement: for each section type a short production cue (3–10 words) describing instrumentation and energy, building contrast across the song: a sparse or intimate verse, a lift into the pre-chorus, the fullest moment in the chorus, a change of colour in the bridge, the biggest final chorus, a gentle or callback outro. Keys: intro, verse, prechorus, chorus, bridge, finalChorus, outro.
- exclude: up to 5 styles, instruments or textures that would pull this song away from its genre and mood. Never exclude the chosen genre, the chosen instrument or the chosen voice.
- bpm: one integer inside the given range.

Only return JSON: {"style":str,"vocal":str,"arrangement":{"intro":str,"verse":str,"prechorus":str,"chorus":str,"bridge":str,"finalChorus":str,"outro":str},"exclude":[str],"bpm":int}`;

export type DirectorInput = {
  genre: string;
  reference: string;
  mood?: string;
  era?: string;
  instrument?: string;
  voice: string;
  bpmRange: [number, number];
  key?: string;
  occasion?: string;
  emotion?: string;
  message?: string;
  lyrics: LyricSection[];
};

export function directorUser(d: DirectorInput): string {
  return (
    `Genre: ${d.genre} (house reference sound: ${d.reference})\n` +
    (d.mood ? `Mood: ${d.mood}\n` : '') +
    (d.era ? `Era: ${d.era}\n` : '') +
    (d.instrument ? `Lead instrument: ${d.instrument}\n` : '') +
    `Voice: ${d.voice}\nBPM range: ${d.bpmRange[0]}-${d.bpmRange[1]}\n` +
    (d.key ? `Key (fixed, chosen by the customer): ${d.key}\n` : '') +
    (d.occasion ? `Occasion: ${d.occasion}\n` : '') +
    (d.emotion ? `Emotional arc of the story: ${d.emotion}\n` : '') +
    (d.message ? `What the song should leave the listener with: ${d.message}\n` : '') +
    `\nFinal lyrics (Vietnamese, for mood and structure only):\n` +
    d.lyrics.map(s => `[${s.name}]\n${s.lines.join('\n')}`).join('\n\n')
  );
}

// ── MV: kich ban + chia SQ + asset toi thieu, theo CAM V1.1 (cam-mv-scriptwriter, cam-sq-breakdown,
// cam-asset-minimizer, cam-shot-designer). Code tu ghep prompt Seedream/Seedance tu cac truong nay.
export const MV_STORY_SYSTEM = `You are the music video director at CAM Creative. You turn a Vietnamese gift song into a short storytelling music video.
Nobody lip-syncs or sings to camera; the characters act the story. The song is added in post; every generated clip is silent.

Input: the client's brief (recipient, relationship, memories, personality, dedication), the lyrics, and a list of BEATS. Each beat has an index, In/Out seconds measured on the real song, its section and the lyric line it covers (or "instrumental"). Beats cover the whole song in order.

Work like this:
1. Extract the emotional narrative from the lyrics and the brief. Write a story spine: setup -> desire -> obstacle -> reversal -> emotional payoff. Do NOT illustrate one image per lyric line; let the lyric be the subtext of the action.
2. Split the song into SQs (sequences). One SQ = one coherent action, mood or transition. An SQ is a run of consecutive beats ("beats": [first, last], inclusive). SQs must cover every beat exactly once, in order, with no gaps or overlaps. Each SQ lasts 5 to 15 seconds (sum of its beats); a single beat longer than 15 s stays alone. Cut where the music changes section or the story pivots, not at equal lengths. Typically 5 to 9 SQs.
3. Minimal assets: the smallest set that can produce every SQ.
   - characters: chr_01 is always the recipient. At most 4, a younger version of a person counts as a separate character (e.g. the recipient as a child). One identity = one id.
   - locations: 2 to 4 physical places; one room = one location. Change place when the story moves to another memory or time.
   - props: only story-critical objects that appear in the brief, at most 2 (often none).
   Never invent people, places, brands, text or big life events that the brief does not support.
4. For each SQ design the shot like a cinematographer: blocking with screen positions, a motivated camera (shot size, lens mm, height, one move with a reason), 2 or 3 non-overlapping action beats with times relative to the SQ start, and exact start and end states so consecutive SQs connect through movement, gaze, a prop or a time change.
5. Variety across the film: alternate wide, medium, close-up and insert framings; change camera height; memories and present use different light or season. Chorus SQs move the story forward with new images, never copy-paste.

Look: photoreal Vietnamese everyday life, real places and objects, warm natural light, cinematic, natural skin. No fantasy unless the story asks for it.
Safety: no violence, nudity, alcohol focus, or minors in risky situations. Children only if the story is about them, shown wholesome.
No text, letters, logos, watermarks or signs with words anywhere.

Field rules:
- logline (Vietnamese, at most 45 words); final_image (Vietnamese, one sentence); spine: 5 short Vietnamese phrases.
- style: English, one line of photographic look shared by every image (film stock feel, palette, light).
- characters[]: id "chr_01".., name, look (English, 25-45 words: age, gender, face, hair, build; for a younger version say whose younger self and the age), wardrobe (English, one main outfit fitting the era).
- locations[]: id "loc_01".., description (English, 30-60 words, positions of door, window and key furniture), light (direction and time of day).
- props[]: id "prop_01".., description (English, 10-30 words).
- sqs[]: beats [first,last]; section (song section); function (Vietnamese, dramatic function, e.g. "setup: giới thiệu"); action (Vietnamese, one sentence a viewer understands, for the storyboard); chr, loc (one id), props (ids, may be empty);
  keyframe (English 40-70 words: the representative frame of this SQ, who is where facing which way, hands, prop state, shot size, camera height and angle; do not describe faces, identity comes from reference images);
  intent (English, one sentence: the emotional beat and what changes);
  blocking (English: screen-left/center/right positions, eyelines, entrances and exits);
  camera (English: shot size, lens e.g. 35mm, aperture e.g. f/2.8, height, the physical move start to end and its motivation);
  timing: 2-3 items {"from":sec,"to":sec,"action":English}, relative to the SQ start, contiguous, last "to" equals the SQ length;
  start_state, end_state (English, exact pose, gaze, prop and wardrobe state);
  transition (English, how it links to the next SQ: cut on action, eyeline match, graphic match or time cut).

Return only JSON:
{"logline":str,"final_image":str,"spine":[str],"style":str,
 "characters":[{"id":"chr_01","name":str,"look":str,"wardrobe":str}],
 "locations":[{"id":"loc_01","description":str,"light":str}],
 "props":[{"id":"prop_01","description":str}],
 "sqs":[{"beats":[0,2],"section":str,"function":str,"action":str,"chr":["chr_01"],"loc":"loc_01","props":[],"keyframe":str,"intent":str,"blocking":str,"camera":str,"timing":[{"from":0,"to":4,"action":str}],"start_state":str,"end_state":str,"transition":str}]}`;

export type MvBeat = {idx: number; start: number; end: number; section: string; lines: string[]; measured: boolean};

export function mvStoryUser(o: {
  relation: string;
  brief: Brief;
  title: string;
  ratio: string;
  photos: number;
  beats: MvBeat[];
}): string {
  const b = o.brief;
  const t = (s: number) => s.toFixed(1);
  return (
    `Song title: ${o.title}\n` +
    `Recipient: ${b.name}. Relationship to the sender: ${o.relation} (the song calls them "${b.you}", the singer is "${b.me}").\n` +
    `Occasion: ${b.occLabel}. Music genre: ${b.genreLabel}.\n` +
    (b.sender ? `Sender: ${b.sender}\n` : '') +
    `Memories (Vietnamese):\n- ${b.memories.join('\n- ')}\n` +
    (b.qualities ? `Personality of the recipient (Vietnamese, for acting and tone only): ${b.qualities}\n` : '') +
    (b.dedication ? `Dedication (Vietnamese): ${b.dedication}\n` : '') +
    (o.photos
      ? `${o.photos} photo(s) of the recipient are given to the image model as identity reference for chr_01; keep chr_01.look short and do not contradict a real photo.\n`
      : `No photos: design chr_01 as an ordinary Vietnamese person matching the relationship and story.\n`) +
    `Aspect ratio: ${o.ratio}.\n` +
    `Beats (In-Out seconds; ~ marks lyric timecodes that are estimated, not measured):\n${o.beats
      .map(s => `${s.idx}. ${t(s.start)}-${t(s.end)}s (${t(s.end - s.start)}s) [${s.section}]${s.measured ? '' : ' ~'} ${s.lines.join(' / ') || '(instrumental)'}`)
      .join('\n')}`
  );
}

/** Tao lai bang loi moi: viet phien ban khac han ban truoc, giu cau chuyen va ten nguoi nhan. */
export const NEW_VERSION_FEEDBACK =
  'Khách muốn một phiên bản lời MỚI cho cùng câu chuyện. Giữ tên người nhận, dịp và các kỷ niệm có thật, nhưng chọn ký ức khác làm điểm nhấn, đổi hình ảnh, cách kể và viết câu điệp khúc mới hoàn toàn. Không lặp lại câu nào của bản trước.';
