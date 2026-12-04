import type { EngineType, VoiceGender } from "./common.js";
import type { VoiceBlendComponent } from "./speech.js";

export interface SeedVoiceDefinition {
  slug: string;
  name: string;
  displayName: string;
  engine: EngineType;
  language: string;
  gender: VoiceGender;
  style: string;
  blendSpec: VoiceBlendComponent[] | null;
  license: string;
  isFeatured: boolean;
  isActive: boolean;
}

const kokoroBase = (
  slug: string,
  name: string,
  displayName: string,
  language: string,
  gender: VoiceGender,
  style: string,
  isFeatured = false,
): SeedVoiceDefinition => ({
  slug,
  name,
  displayName,
  engine: "ENGINE_A",
  language,
  gender,
  style,
  blendSpec: null,
  license: "Apache-2.0",
  isFeatured,
  isActive: true,
});

/**
 * All 54 Kokoro v1.0 pretrained speaker embeddings verified against
 * ~/.local/share/kokoro/voices-v1.0.bin using espeak-ng supported language codes.
 */
export const KOKORO_V1_BASE_VOICES: readonly SeedVoiceDefinition[] = [
  // American English Female (11)
  kokoroBase("af_alloy", "Alloy", "American Female - Alloy", "en-us", "FEMALE", "Balanced Neutral"),
  kokoroBase("af_aoede", "Aoede", "American Female - Aoede", "en-us", "FEMALE", "Poetic & Expressive"),
  kokoroBase("af_bella", "Bella", "American Female - Bella", "en-us", "FEMALE", "Warm & Clear", true),
  kokoroBase("af_heart", "Heart", "American Female - Heart", "en-us", "FEMALE", "Intimate & Natural", true),
  kokoroBase("af_jessica", "Jessica", "American Female - Jessica", "en-us", "FEMALE", "Crisp Studio"),
  kokoroBase("af_kore", "Kore", "American Female - Kore", "en-us", "FEMALE", "Youthful & Bright"),
  kokoroBase("af_nicole", "Nicole", "American Female - Nicole", "en-us", "FEMALE", "Professional ASMR"),
  kokoroBase("af_nova", "Nova", "American Female - Nova", "en-us", "FEMALE", "Modern Conversational"),
  kokoroBase("af_river", "River", "American Female - River", "en-us", "FEMALE", "Calm Flowing"),
  kokoroBase("af_sarah", "Sarah", "American Female - Sarah", "en-us", "FEMALE", "Friendly Narration"),
  kokoroBase("af_sky", "Sky", "American Female - Sky", "en-us", "FEMALE", "Energetic & Airy"),

  // American English Male (9)
  kokoroBase("am_adam", "Adam", "American Male - Adam", "en-us", "MALE", "Deep & Authoritative", true),
  kokoroBase("am_echo", "Echo", "American Male - Echo", "en-us", "MALE", "Resonant Studio"),
  kokoroBase("am_eric", "Eric", "American Male - Eric", "en-us", "MALE", "Steady Documentary"),
  kokoroBase("am_fenrir", "Fenrir", "American Male - Fenrir", "en-us", "MALE", "Gravelly Intense"),
  kokoroBase("am_liam", "Liam", "American Male - Liam", "en-us", "MALE", "Narrative"),
  kokoroBase("am_michael", "Michael", "American Male - Michael", "en-us", "MALE", "Confident Storyteller", true),
  kokoroBase("am_onyx", "Onyx", "American Male - Onyx", "en-us", "MALE", "Velvet Baritone"),
  kokoroBase("am_puck", "Puck", "American Male - Puck", "en-us", "MALE", "Expressive & Witty"),
  kokoroBase("am_santa", "Santa", "American Male - Santa", "en-us", "MALE", "Jolly Character"),

  // British English Female (4)
  kokoroBase("bf_alice", "Alice", "British Female - Alice", "en-gb", "FEMALE", "Refined RP"),
  kokoroBase("bf_emma", "Emma", "British Female - Emma", "en-gb", "FEMALE", "Clear Editorial", true),
  kokoroBase("bf_isabella", "Isabella", "British Female - Isabella", "en-gb", "FEMALE", "Elegant Classic"),
  kokoroBase("bf_lily", "Lily", "British Female - Lily", "en-gb", "FEMALE", "Soft Storytelling"),

  // British English Male (4)
  kokoroBase("bm_daniel", "Daniel", "British Male - Daniel", "en-gb", "MALE", "Broadcast News"),
  kokoroBase("bm_fable", "Fable", "British Male - Fable", "en-gb", "MALE", "Theatrical Fiction"),
  kokoroBase("bm_george", "George", "British Male - George", "en-gb", "MALE", "Distinguished Warm", true),
  kokoroBase("bm_lewis", "Lewis", "British Male - Lewis", "en-gb", "MALE", "Measured Documentary"),

  // Spanish (3)
  kokoroBase("ef_dora", "Dora", "Spanish Female - Dora", "es", "FEMALE", "Clear Narrative"),
  kokoroBase("em_alex", "Alex", "Spanish Male - Alex", "es", "MALE", "Conversational"),
  kokoroBase("em_santa", "Santa ES", "Spanish Male - Santa", "es", "MALE", "Character Deep"),

  // French (1)
  kokoroBase("ff_siwis", "Siwis", "French Female - Siwis", "fr-fr", "FEMALE", "Natural Parisian", true),

  // Hindi (4)
  kokoroBase("hf_alpha", "Alpha HI", "Hindi Female - Alpha", "hi", "FEMALE", "Clear Studio", true),
  kokoroBase("hf_beta", "Beta HI", "Hindi Female - Beta", "hi", "FEMALE", "Warm Expressive"),
  kokoroBase("hm_omega", "Omega HI", "Hindi Male - Omega", "hi", "MALE", "Deep Narrative", true),
  kokoroBase("hm_psi", "Psi HI", "Hindi Male - Psi", "hi", "MALE", "Conversational"),

  // Italian (2)
  kokoroBase("if_sara", "Sara", "Italian Female - Sara", "it", "FEMALE", "Lyrical Clear"),
  kokoroBase("im_nicola", "Nicola", "Italian Male - Nicola", "it", "MALE", "Expressive"),

  // Japanese (5)
  kokoroBase("jf_alpha", "Alpha JA", "Japanese Female - Alpha", "ja", "FEMALE", "Clear Tokyo", true),
  kokoroBase("jf_gongitsune", "Gongitsune", "Japanese Female - Gongitsune", "ja", "FEMALE", "Folktale Narrative"),
  kokoroBase("jf_nezumi", "Nezumi", "Japanese Female - Nezumi", "ja", "FEMALE", "Soft Anime"),
  kokoroBase("jf_tebukuro", "Tebukuro", "Japanese Female - Tebukuro", "ja", "FEMALE", "Gentle Story"),
  kokoroBase("jm_kumo", "Kumo", "Japanese Male - Kumo", "ja", "MALE", "Calm Narrative"),

  // Brazilian Portuguese (3)
  kokoroBase("pf_dora", "Dora PT", "Portuguese Female - Dora", "pt-br", "FEMALE", "Warm Brazilian"),
  kokoroBase("pm_alex", "Alex PT", "Portuguese Male - Alex", "pt-br", "MALE", "Crisp Narrative"),
  kokoroBase("pm_santa", "Santa PT", "Portuguese Male - Santa", "pt-br", "MALE", "Deep Character"),

  // Mandarin Chinese (8)
  kokoroBase("zf_xiaobei", "Xiaobei", "Mandarin Female - Xiaobei", "cmn", "FEMALE", "Bright Narrative"),
  kokoroBase("zf_xiaoni", "Xiaoni", "Mandarin Female - Xiaoni", "cmn", "FEMALE", "Gentle Conversational"),
  kokoroBase("zf_xiaoxiao", "Xiaoxiao", "Mandarin Female - Xiaoxiao", "cmn", "FEMALE", "Expressive Studio", true),
  kokoroBase("zf_xiaoyi", "Xiaoyi", "Mandarin Female - Xiaoyi", "cmn", "FEMALE", "Calm Editorial"),
  kokoroBase("zm_yunjian", "Yunjian", "Mandarin Male - Yunjian", "cmn", "MALE", "Dramatic Action"),
  kokoroBase("zm_yunxi", "Yunxi", "Mandarin Male - Yunxi", "cmn", "MALE", "Youthful Storyteller"),
  kokoroBase("zm_yunxia", "Yunxia", "Mandarin Male - Yunxia", "cmn", "MALE", "Clear Broadcast"),
  kokoroBase("zm_yunyang", "Yunyang", "Mandarin Male - Yunyang", "cmn", "MALE", "Authoritative Anchor"),
];

/**
 * Curated Manhwa / YouTube Storyteller weighted speaker blends carried over from Aniflow.
 */
export const ANIFLOW_BLEND_VOICES: readonly SeedVoiceDefinition[] = [
  {
    slug: "am_adam_michael",
    name: "YouTube Storyteller (Adam + Michael)",
    displayName: "YouTube Storyteller (60% Adam + 40% Michael)",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Balanced Storytelling",
    blendSpec: [
      { voiceId: "am_adam", weight: 0.6 },
      { voiceId: "am_michael", weight: 0.4 },
    ],
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    slug: "am_adam_puck",
    name: "Comedy Narrator (Adam + Puck)",
    displayName: "Comedy Narrator (65% Adam + 35% Puck)",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Upbeat & Witty",
    blendSpec: [
      { voiceId: "am_adam", weight: 0.65 },
      { voiceId: "am_puck", weight: 0.35 },
    ],
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    slug: "am_adam_fenrir",
    name: "Dramatic Narrator (Adam + Fenrir)",
    displayName: "Dramatic Narrator (60% Adam + 40% Fenrir)",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Deep Dramatic",
    blendSpec: [
      { voiceId: "am_adam", weight: 0.6 },
      { voiceId: "am_fenrir", weight: 0.4 },
    ],
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
];

/**
 * Engine B fine-tuned Vaani Acoustic voices.
 */
export const ENGINE_B_SEED_VOICES: readonly SeedVoiceDefinition[] = [
  {
    slug: "vaani_editorial_v1",
    name: "Vaani Editorial v1",
    displayName: "Vaani Editorial v1 (Fine-Tuned English)",
    engine: "ENGINE_B",
    language: "en-us",
    gender: "MALE",
    style: "Warm Studio Documentary",
    blendSpec: null,
    license: "Vaani-Consent-Verified-1.0",
    isFeatured: true,
    isActive: true,
  },
  {
    slug: "vaani_hindi_warm_v1",
    name: "Vaani Hindi Warm v1",
    displayName: "Vaani Hindi Warm v1 (Fine-Tuned Hindi)",
    engine: "ENGINE_B",
    language: "hi",
    gender: "FEMALE",
    style: "Intimate Hindi Storytelling",
    blendSpec: null,
    license: "Vaani-Consent-Verified-1.0",
    isFeatured: true,
    isActive: true,
  },
];

export const ALL_SEED_VOICES: readonly SeedVoiceDefinition[] = [
  ...KOKORO_V1_BASE_VOICES,
  ...ANIFLOW_BLEND_VOICES,
  ...ENGINE_B_SEED_VOICES,
];
