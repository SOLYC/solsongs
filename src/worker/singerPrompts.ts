// Prompt quay video ban hat. `h3Prompt` cho don moi (MiniMax H3), `cameraPrompt` cho don da quay bang HappyWan.
// Bi mat kinh doanh: chi import trong worker, khong tra ra API.
// Image 1 = anh khach (don cu: to nhan vat), Image 2 = phong thu, Audio 1 = doan nhac (dung thu tu imageUrls / audioUrls).
const AVOID = `Audio generation, audio regeneration, AI-generated singing, synthesized vocals, voice replacement, voice cloning, reconstructed audio, alternative singing performance, modified soundtrack, altered vocal identity, changed lyrics, incorrect pronunciation, pitch shifting, tempo changes, music remixing, remastering, audio normalization, time stretching, audio trimming, audio looping, additional vocals, additional music, artificial breathing, environmental sounds, artificial reverb, sound effects, audio distortion, audio synchronization drift, inaccurate lip sync, delayed lip movement, incorrect phonemes, imaginary lyrics, singing during instrumental sections, mouth movement without vocals, lip-syncing to instruments, premature singing, delayed mouth closure, repetitive jaw movement, exaggerated mouth opening, distorted lips, unnatural teeth, facial distortion, identity drift, face replacement, robotic gestures, excessive head movement, microphone covering mouth, deformed hands, extra fingers, clothing changes, location changes, camera shake, flickering, morphing, subtitles, text, watermark.`;

/** 3 goc may theo thu tu doan nhac: chinh dien, trai 30 do, phai 15 do can mat. */
const CAMERA_PROMPTS: readonly string[] = [
  `Create a cinematic, photorealistic music video performance as the opening segment of a continuous professional recording studio session.

Image 1 = EXACT CHARACTER IDENTITY.
Image 2 = EXACT RECORDING STUDIO LOCATION.
Audio 1 = IMMUTABLE ORIGINAL SOUNDTRACK AND EXCLUSIVE LIP-SYNC SOURCE.

ABSOLUTE MASTER AUDIO LOCK – HIGHEST PRIORITY:

Use Audio 1 directly as the final soundtrack. Treat it as a finished, immutable, read-only master recording.

AUDIO INPUT = Audio 1.
AUDIO OUTPUT = EXACT ORIGINAL Audio 1.

Preserve every original audio sample, the singer's exact voice, vocal identity, lyrics, pronunciation, melody, pitch, tempo, rhythm, instruments, backing vocals, breathing, vibrato, dynamics, stereo balance, recording quality, silence, and duration.

Never generate, regenerate, reconstruct, reinterpret, remix, remaster, enhance, replace, or modify any part of the audio.

No voice synthesis, voice cloning, additional singing, additional music, sound effects, environmental sounds, artificial breathing, reverb, normalization, pitch correction, time stretching, trimming, or looping.

Use direct audio passthrough whenever supported.

The original audio timeline is the only master clock.

Playback speed = 1.000x.
Audio offset = 0 ms.
Video duration = Exact Audio 1 duration.

Adjust visual animation exclusively to match the original audio. Never modify the audio to match the video.

PRECISE AUDIO-DRIVEN LIP SYNC:

Use the original lead singing vocals in Audio 1 as the exclusive driver of mouth movements.

Match every phoneme, syllable, vowel, consonant, Vietnamese pronunciation, sustained note, vocal ornamentation, and phrase ending with frame-accurate synchronization.

Create realistic lip, jaw, tongue, cheek, and chin movements. Maintain correct vowel shapes throughout sustained notes and natural articulation during fast lyrics.

No delayed articulation, synchronization drift, skipped syllables, invented lyrics, or repetitive mouth movements.

Prioritize accurate lip synchronization above all other visual movements.

STRICT VOCAL DETECTION:

Only sing when the original lead singing vocals are audible.

NO LEAD VOCALS = NO SINGING.

During instrumental introductions, musical breaks, vocal pauses, and instrumental passages, keep the lips naturally closed and the jaw relaxed.

Never imitate instruments, beats, backing vocals, or echoes.

Begin singing precisely when the original vocals start and stop when they end.

CHARACTER AND LOCATION:

Reconstruct exactly one person from Image 1. Preserve the original facial identity, facial proportions, age, hairstyle, skin texture, body shape, clothing, and accessories.

Maintain maximum facial resemblance without beautification or identity changes.

Place the singer naturally seated on the central vocal stool in Image 2.

Preserve the exact studio architecture, microphone, furniture, decorations, lighting, atmosphere, and color palette.

Maintain physically accurate seated posture and realistic interaction with the microphone.

CAMERA – FRONT MEDIUM SHOT:

Perfectly centered, straight-on frontal camera angle at the seated singer's eye level.

Natural 50mm cinema lens perspective.

Frame the singer from approximately the waist upward, including the face, shoulders, upper body, forearms, and natural hand gestures.

Keep the microphone slightly offset from the mouth to maintain clear lip visibility.

Create a balanced, symmetrical cinematic composition that establishes the singer and recording studio environment.

Stable locked camera, no zoom, no camera translation, no cuts.

EMOTIONAL PERFORMANCE:

Create a natural, intimate opening performance.

During instrumental moments, allow the singer to quietly feel the music through expressive eyes, gentle breathing, subtle head movements, and relaxed hands while keeping the mouth closed.

During singing, create meaningful eye contact, natural blinking, delicate facial expressions, subtle eyebrow movements, and emotional connection with the lyrics.

Allow gentle hand gestures, slowly opening the palms, softly raising one hand, and naturally resting the hands between phrases.

Adapt emotional intensity to the actual original vocals.

Avoid exaggerated gestures and excessive head movements.

VISUAL CONSISTENCY:

Photorealistic skin, accurate anatomy, realistic hands, smooth natural movement, cinematic lighting, sharp facial details, and consistent character identity.

No face distortion, duplicated characters, extra fingers, flickering, morphing, subtitles, or watermarks.

FINAL ABSOLUTE RULES:

ORIGINAL Audio 1 MUST REMAIN COMPLETELY UNCHANGED.
GENERATE VISUAL ANIMATION ONLY.
EXACT LEAD VOCAL LIP SYNCHRONIZATION.
NO SINGING DURING NON-VOCAL SECTIONS.
NEVER GENERATE A REPLACEMENT SOUNDTRACK.

AVOID: ${AVOID}`,
  `Create a cinematic, photorealistic music video performance as the second camera angle of the same continuous professional recording studio session.

Image 1 = EXACT CHARACTER IDENTITY.
Image 2 = EXACT RECORDING STUDIO LOCATION.
Audio 1 = IMMUTABLE ORIGINAL SOUNDTRACK AND EXCLUSIVE LIP-SYNC SOURCE.

ABSOLUTE MASTER AUDIO LOCK – HIGHEST PRIORITY:

Use Audio 1 directly as the final soundtrack. Treat it as a finished, immutable, read-only master recording.

AUDIO INPUT = Audio 1.
AUDIO OUTPUT = EXACT ORIGINAL Audio 1.

Preserve every original audio sample, the singer's exact voice, vocal identity, lyrics, pronunciation, melody, pitch, tempo, rhythm, instruments, backing vocals, breathing, vibrato, dynamics, stereo balance, recording quality, silence, and duration.

Never generate, regenerate, reconstruct, reinterpret, remix, remaster, enhance, replace, or modify any part of the audio.

No voice synthesis, voice cloning, additional singing, additional music, sound effects, environmental sounds, artificial breathing, reverb, normalization, pitch correction, time stretching, trimming, or looping.

Use direct audio passthrough whenever supported.

The original audio timeline is the only master clock.

Playback speed = 1.000x.
Audio offset = 0 ms.
Video duration = Exact Audio 1 duration.

Adjust visual animation exclusively to match the original audio. Never modify the audio to match the video.

PRECISE AUDIO-DRIVEN LIP SYNC:

Use the original lead singing vocals in Audio 1 as the exclusive driver of mouth movements.

Match every phoneme, syllable, vowel, consonant, Vietnamese pronunciation, sustained note, vocal ornamentation, and phrase ending with frame-accurate synchronization.

Maintain anatomically accurate lip movements from the three-quarter camera perspective.

Preserve realistic mouth depth, lip projection, jaw movement, and natural articulation.

Maintain correct vowel shapes throughout sustained notes.

No delayed articulation, synchronization drift, skipped syllables, invented lyrics, or repetitive mouth movements.

Prioritize accurate lip synchronization above all other visual movements.

STRICT VOCAL DETECTION:

Only sing when the original lead singing vocals are audible.

NO LEAD VOCALS = NO SINGING.

During instrumental passages, musical breaks, and vocal pauses, keep the lips naturally closed and the jaw relaxed.

Never imitate instruments, beats, backing vocals, or echoes.

Resume singing precisely when the original vocals return.

CHARACTER AND LOCATION CONTINUITY:

Reconstruct exactly one person from Image 1.

Preserve the original facial identity, facial proportions, age, hairstyle, skin texture, body shape, clothing, and accessories.

Maintain maximum facial resemblance from the new camera angle.

Keep the singer seated on the same central vocal stool in Image 2, facing the original microphone position.

Preserve the same recording studio, furniture, decorations, microphone, lighting direction, environment, and color grading.

Maintain the physical position and orientation of the singer, stool, and microphone.

The camera position changes while the performance environment remains physically consistent.

CAMERA – LEFT THREE-QUARTER MEDIUM CLOSE-UP:

Position the camera approximately 30 degrees to the singer's left at seated eye level.

Natural 65mm cinema lens perspective.

Create a cinematic three-quarter medium close-up framing the singer from the lower chest upward.

Both eyes and the complete mouth must remain clearly visible.

Keep the singer naturally oriented toward the original microphone.

The singer should appear unaware of the secondary camera, emotionally focused on the music.

Create gentle foreground microphone depth and beautiful softly blurred studio background lights.

Maintain a clear unobstructed view of the lips.

Reconstruct the original studio perspective correctly from this camera position.

Stable locked camera throughout. No orbiting, zooming, panning, or camera transitions.

EMOTIONAL PERFORMANCE:

Create a deeply immersive and emotionally connected singing performance.

Use expressive eyes, thoughtful downward glances, gentle eye closure, delicate eyebrow tension, and realistic facial micro-expressions.

Allow the singer to naturally lean slightly toward the microphone during intimate vocal moments.

Use subtle head tilts, controlled shoulder movements, and realistic breathing.

Occasionally bring one hand toward the heart, gently open the palm, or slowly extend the hand when supported by the lyrics.

Allow gestures to enter and leave the frame naturally.

During instrumental passages, maintain emotional presence through the eyes and body language while keeping the mouth closed.

Avoid excessive acting, repetitive gestures, and unnecessary head rotation.

VISUAL CONSISTENCY:

Professional cinematic live studio session, photorealistic skin texture, realistic anatomy, smooth motion, natural depth of field, and accurate facial geometry.

No identity drift, facial distortion, artificial expressions, deformed hands, background changes, flickering, morphing, subtitles, or watermarks.

FINAL ABSOLUTE RULES:

ORIGINAL Audio 1 MUST REMAIN COMPLETELY UNCHANGED.
GENERATE VISUAL ANIMATION ONLY.
EXACT LEAD VOCAL LIP SYNCHRONIZATION.
NO SINGING DURING NON-VOCAL SECTIONS.
NEVER GENERATE A REPLACEMENT SOUNDTRACK.

AVOID: ${AVOID}`,
  `Create a cinematic, photorealistic music video performance as the third and final camera angle of the same continuous professional recording studio session.

Image 1 = EXACT CHARACTER IDENTITY.
Image 2 = EXACT RECORDING STUDIO LOCATION.
Audio 1 = IMMUTABLE ORIGINAL SOUNDTRACK AND EXCLUSIVE LIP-SYNC SOURCE.

ABSOLUTE MASTER AUDIO LOCK – HIGHEST PRIORITY:

Use Audio 1 directly as the final soundtrack. Treat it as a finished, immutable, read-only master recording.

AUDIO INPUT = Audio 1.
AUDIO OUTPUT = EXACT ORIGINAL Audio 1.

Preserve every original audio sample, the singer's exact voice, vocal identity, lyrics, pronunciation, melody, pitch, tempo, rhythm, instruments, backing vocals, breathing, vibrato, dynamics, stereo balance, recording quality, silence, and duration.

Never generate, regenerate, reconstruct, reinterpret, remix, remaster, enhance, replace, or modify any part of the audio.

No voice synthesis, voice cloning, additional singing, additional music, sound effects, environmental sounds, artificial breathing, reverb, normalization, pitch correction, time stretching, trimming, or looping.

Preserve the original ending, instrumental outro, final notes, natural audio decay, and silence exactly as uploaded.

Do not add artificial fade-in or fade-out effects.

Use direct audio passthrough whenever supported.

The original audio timeline is the only master clock.

Playback speed = 1.000x.
Audio offset = 0 ms.
Video duration = Exact Audio 1 duration.

Adjust visual animation exclusively to match the original audio. Never modify the audio to match the video.

ULTRA-PRECISE CLOSE-UP LIP SYNCHRONIZATION:

Use the original lead singing vocals in Audio 1 as the exclusive driver of mouth movements.

Match every phoneme, syllable, vowel, consonant, Vietnamese pronunciation, sustained note, vocal ornamentation, and phrase ending with frame-accurate synchronization.

Create exceptionally detailed and realistic movements of the lips, jaw, tongue, cheeks, and surrounding facial muscles.

Preserve the exact original lip shape and facial anatomy from Image 1.

Maintain accurate vowel shapes throughout sustained notes and natural transitions during vocal runs.

Express powerful singing through controlled facial muscle tension and realistic articulation.

Avoid excessive jaw opening, distorted lips, unnatural teeth, tongue artifacts, and exaggerated mouth movements.

No delayed articulation, synchronization drift, skipped syllables, invented lyrics, or repetitive mouth movements.

Lip synchronization has absolute priority over emotional facial animation.

STRICT VOCAL DETECTION:

Only sing when the original lead singing vocals are audible.

NO LEAD VOCALS = NO SINGING.

During instrumental passages, vocal pauses, and the final instrumental outro, keep the lips naturally closed and the jaw relaxed.

Never imitate instruments, beats, backing vocals, harmonies, or echoes.

Complete the final sung syllable precisely with the original vocal timing.

Immediately stop singing after the final lead vocal ends.

Do not continue moving the mouth during the remaining instrumental music.

CHARACTER AND LOCATION CONTINUITY:

Reconstruct exactly one person from Image 1.

Use the large facial portrait as the primary identity reference.

Preserve exact facial geometry, natural asymmetry, eyes, eyebrows, nose, lips, jawline, age, wrinkles, skin texture, hairstyle, and distinctive facial details.

Maximum facial resemblance is mandatory.

No beautification, skin smoothing, rejuvenation, or facial reinterpretation.

Keep the singer seated in the same physical position inside Image 2.

Maintain the same microphone, clothing, lighting direction, studio atmosphere, and environmental details.

CAMERA – EMOTIONAL RIGHT CLOSE-UP:

Position the camera approximately 15 degrees to the singer's right at seated eye level.

Natural 85mm portrait cinema lens perspective.

Create an intimate cinematic close-up framing the singer from the upper chest to the complete top of the head.

The face dominates the composition.

Both eyes and the complete mouth must remain clearly visible and sharply focused.

Keep the microphone subtly visible near the lower side of the frame without obscuring the lips.

Create beautiful cinematic background bokeh while preserving recognizable colors and lighting from Image 2.

Stable locked camera. No zoom, no orbiting, no panning, and no scene transitions.

DEEP EMOTIONAL PERFORMANCE:

Interpret the emotional climax and ending directly from the actual vocal delivery of Audio 1.

Create deeply expressive eyes, subtle emotional tension, delicate eyebrow movements, natural blinking, and authentic facial micro-expressions.

Allow meaningful eye closure during emotionally powerful sustained notes.

Use subtle chin elevation, controlled breathing, slight head movements, and natural facial relaxation.

Express vulnerability, tenderness, passion, longing, happiness, or sadness according to the original song.

Allow occasional subtle hand gestures near the chest when naturally visible within the frame.

Never force hands into the close-up composition.

Avoid exaggerated crying, theatrical acting, excessive head movements, and artificial dramatic expressions.

FINAL PERFORMANCE MOMENTS:

When the actual lead vocals end, gently relax the facial muscles, close the lips naturally, and maintain a meaningful emotional gaze.

During the instrumental outro, allow quiet reflection, subtle breathing, and emotional stillness.

Maintain the character's presence until the exact final moment of Audio 1.

Do not invent an ending gesture unsupported by the original music.

Do not fade the image or audio automatically.

VISUAL CONSISTENCY:

High-end cinematic portrait photography, natural skin texture, realistic eyes, accurate lip anatomy, subtle facial details, professional studio lighting, and smooth temporal consistency.

No facial distortion, identity drift, artificial skin, mouth deformation, flickering, morphing, subtitles, or watermarks.

FINAL ABSOLUTE RULES:

ORIGINAL Audio 1 MUST REMAIN COMPLETELY UNCHANGED.
GENERATE VISUAL ANIMATION ONLY.
EXACT LEAD VOCAL LIP SYNCHRONIZATION.
NO SINGING DURING NON-VOCAL SECTIONS.
PRESERVE THE COMPLETE ORIGINAL AUDIO ENDING.
NEVER GENERATE A REPLACEMENT SOUNDTRACK.

AVOID: ${AVOID}`,
];

const IDENTITY = 'Image 1 = EXACT CHARACTER IDENTITY.';
const PORTRAIT = 'Use the large facial portrait as the primary identity reference.';
/** `photo`: quay thang tu anh khach. Ca 3 goc nhan cung mot doan khoa trang phuc vi moi goc quay rieng. null: to nhan vat (don cu). */
export function cameraPrompt(i: number, photo: {look?: string} | null): string {
  const p = CAMERA_PROMPTS[i];
  if (!photo) return p;
  const lock = `${IDENTITY} It is an ordinary photo of the singer: take only the person from it.

IMAGE 1 USAGE: ignore its background, pose, framing, camera angle, lighting, color cast, printed text and any other object. Place the person in Image 2 with the lighting of Image 2.

WARDROBE LOCK: the same single outfit is worn in every camera angle of this session.${photo.look ? ` Exact wardrobe: ${photo.look}` : ''} Clothing visible in Image 1 has priority. Never change, add or remove garments, colors, patterns, collar, sleeve length, glasses or jewelry.`;
  return p.replace(IDENTITY, () => lock).replace(PORTRAIT, 'Use the face in Image 1 as the primary identity reference.');
}

// ── MiniMax H3 (tu 2026-12-25): moi clip 5-15 giay, ba goc luan phien. Than prompt chung, chi khac phan CAMERA ──
const LOCKED = 'The camera is locked off on a tripod for the whole clip: the viewpoint, distance and framing in the last frame are identical to the first frame. No orbit, no pan, no push-in, no cuts, no transitions, no automatic reframing, no text, no subtitles. Both eyes and the whole mouth stay visible and in sharp focus.';
const H3_CAMERAS: readonly string[] = [
  `CAMERA, FRONT MEDIUM SHOT:

Straight-on frontal view at the seated singer's eye level, natural 50mm lens perspective, framed from the waist up, centered in the studio.

${LOCKED}`,
  `CAMERA, LEFT THREE-QUARTER MEDIUM CLOSE-UP:

The camera stands about 30 degrees to the singer's left at seated eye level, 65mm lens perspective, framed from the lower chest up, softly blurred studio background. The singer keeps facing the microphone, not the camera.

${LOCKED}`,
  `CAMERA, INTIMATE CLOSE-UP:

The camera stands about 15 degrees to the singer's right at seated eye level, 85mm lens perspective, framed from the shoulders up with the whole head in frame, softly blurred studio background. Hands stay low, away from the face.

${LOCKED}`,
];
/** goc: 0 chinh dien, 1 nghieng trai, 2 can mat. */
export function h3Prompt(angle: number, look?: string): string {
  const camera = H3_CAMERAS[angle];
  const wardrobe = `The same single outfit is worn in every shot of this session.${look ? ` Exact wardrobe: ${look}` : ''} Clothing visible in <<<image_1>>> has priority. Never change, add or remove garments, colors, patterns, glasses or jewelry.`;
  return `Create a single continuous photorealistic video shot of a person silently lip-syncing to a pre-existing audio playback.

REFERENCE ROLES:

<<<image_1>>> — Character appearance reference.
<<<image_2>>> — Physical environment reference.
<<<audio_1>>> — External playback track and fixed timing reference.

This is a silent visual performance recorded against an existing playback track.

The person is wearing an invisible in-ear monitor and silently articulating the words they hear.

AUDIO HANDLING:

Treat <<<audio_1>>> as a read-only external media asset.

Use the supplied recording directly without interpreting, reconstructing, or generating its content.

Preserve the exact original timeline and sequence of <<<audio_1>>>.

Every original timestamp must remain unchanged.

The supplied clip may begin or end in the middle of a musical phrase. Preserve these boundaries exactly.

Do not introduce a beginning, ending, transition, buildup, climax, or resolution.

Do not complete unfinished phrases.

Do not rearrange any section.

Do not adapt the recording to the video duration.

Do not generate any independent audio.

The scene itself produces absolutely no sound.

If direct original audio passthrough is available, retain the exact supplied <<<audio_1>>>.

Otherwise, produce a completely silent visual track.

Never substitute generated audio for the original recording.

FRAME-ACCURATE VISUAL SYNCHRONIZATION:

Use the absolute timestamps of <<<audio_1>>> to determine the character's facial animation.

At every moment, the character's mouth must visually correspond to the lead vocal sound occurring at that exact position in <<<audio_1>>>.

Maintain a continuous one-to-one temporal relationship between the supplied audio and generated video.

Frame zero corresponds to audio timestamp zero.

Preserve all original timing intervals, pauses, articulation durations, and phrase boundaries.

Analyze the actual audible pronunciation directly.

Accurately reproduce the visible articulation of Vietnamese words, syllables, consonants, vowels, and connected sounds.

Maintain natural lip closure, realistic jaw displacement, subtle cheek movement, and smooth transitions between mouth shapes.

During sustained vowels, maintain the corresponding mouth shape for the exact original duration.

Do not introduce independent mouth rhythms or additional articulation.

VOCAL ACTIVITY RULE:

Visible mouth articulation occurs exclusively during the original lead vocal activity.

Whenever the lead voice is absent, maintain gently closed lips and a relaxed jaw.

Ignore instruments, percussion, background accompaniment, backing vocals, echoes, and ambient sounds when determining mouth movement.

No imaginary words.
No additional syllables.
No premature articulation.
No continued articulation after the voice stops.

CHARACTER:

Generate exactly one person based on <<<image_1>>>.

Preserve the exact facial identity, facial geometry, natural skin texture, age, hairstyle, clothing, and physical proportions.

Maintain consistent identity throughout every frame.

${wardrobe}

ENVIRONMENT:

Place the character naturally seated on the central vocal stool in <<<image_2>>>.

Preserve the existing environment, microphone, furniture, lighting, decorations, and spatial arrangement.

The microphone is an inactive visual prop.

Keep the microphone slightly beside the face, maintaining a completely unobstructed view of the lips.

NATURAL VISUAL PERFORMANCE:

The character listens attentively to the external playback and expresses its emotional nuances through natural facial micro-expressions.

Include expressive eyes, gentle blinking, subtle eyebrow movements, occasional eye closure, relaxed shoulders, and delicate breathing movements.

Allow meaningful hand gestures, gently opening the palms, bringing one hand toward the chest, and naturally resting the hands between expressive moments.

Maintain controlled head movement and realistic human anatomy.

During non-vocal passages, continue subtle emotional acting while keeping the lips closed.

${camera}

FINAL OUTPUT CONTRACT:

Visual animation only.
External playback timing only.
No independent sound production.
No generated soundtrack.
No audio reconstruction.
No temporal restructuring.
No invented vocal performance.

Every visual frame must follow the existing <<<audio_1>>> timeline exactly.

Preserve the supplied recording unchanged or output silence.

Never create alternative audio.`;
}

export const FACE_CHECK_SYSTEM = 'You check whether a photo is technically usable as a portrait reference. You never identify the person. Answer with one JSON object only.';
export const FACE_CHECK_PROMPT =
  'Look at the photo and return JSON: {"faces": number of clearly visible human faces (ignore tiny blurred background passers-by), ' +
  '"real": true if it is a photograph of a real-looking person, false for drawings, cartoons or 3D characters, ' +
  '"mouth": true if both eyes and the whole mouth are uncovered (no mask, no dark sunglasses, no hand or object over the mouth), ' +
  '"large": true if the main face height is at least about one eighth of the image height, "clear": true if the face is reasonably sharp and well lit, ' +
  '"presents": "male" if most viewers would clearly expect a male singing voice from this adult\'s overall appearance, "female" if clearly a female one, "unsure" if it is a child or not obvious, ' +
  '"look": one English sentence of at most 45 words describing only wardrobe and grooming, as a complete modest outfit from head to waist: garment type, exact color, pattern, collar or neckline, sleeve length, visible jewelry, glasses, hair length and color. ' +
  'Where clothing is cropped out or not visible, complete it with one plain, simple garment that fits what is visible and state its color, collar and sleeves. If the person wears little clothing, describe a plain modest shirt instead. ' +
  'Do not describe the face, body, ethnicity, age or background, and do not copy any text seen in the photo}';
