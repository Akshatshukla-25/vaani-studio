import {
  ALL_SEED_VOICES,
  type SeedVoiceDefinition,
  type VoiceDto,
} from "@vaani/contracts";

export const PUBLIC_AUDITION_VOICE_SLUGS = new Set<string>([
  "af_heart",
  "af_bella",
  "af_nicole",
  "af_nova",
  "am_adam",
  "am_michael",
  "am_fenrir",
  "am_puck",
  "am_adam_michael",
  "am_adam_puck",
  "am_adam_fenrir",
  "bf_emma",
  "bm_george",
  "ff_siwis",
  "hf_alpha",
  "hm_omega",
  "jf_alpha",
  "zf_xiaoxiao",
  "vaani_editorial_v1",
  "vaani_hindi_warm_v1",
]);

export interface AuditionPreset {
  id: string;
  label: string;
  voiceId: string;
  engine: "ENGINE_A" | "ENGINE_B";
  language: string;
  speed: number;
  text: string;
}

export const HERO_AUDITION_PRESETS: readonly AuditionPreset[] = [
  {
    id: "english-editorial",
    label: "English Editorial",
    voiceId: "af_heart",
    engine: "ENGINE_A",
    language: "en-us",
    speed: 1.0,
    text: "Precision speech synthesis turns written scripts into broadcast-ready voice performance across nine languages.",
  },
  {
    id: "hindi-narrative",
    label: "Hindi Narrative",
    voiceId: "hf_alpha",
    engine: "ENGINE_A",
    language: "hi",
    speed: 1.0,
    text: "नमस्ते, वाणी स्टूडियो में आपका स्वागत है। यह बहुभाषी ध्वनि संश्लेषण का जीवंत उदाहरण है।",
  },
  {
    id: "japanese-anime",
    label: "Japanese Anime",
    voiceId: "jf_alpha",
    engine: "ENGINE_A",
    language: "ja",
    speed: 1.0,
    text: "新しい物語の幕が上がります。澄んだ声と確かな音響で、言葉に生命を吹き込みます。",
  },
  {
    id: "manhwa-storyteller",
    label: "Manhwa Storyteller",
    voiceId: "am_adam_michael",
    engine: "ENGINE_A",
    language: "en-us",
    speed: 1.06,
    text: "The dungeon gate flickers crimson as every sensor goes dead, and for the first time, the System speaks.",
  },
];

export const ENGINE_B_PRESETS: readonly AuditionPreset[] = [
  {
    id: "engine-b-editorial",
    label: "Vaani Acoustic v1 (EN)",
    voiceId: "vaani_editorial_v1",
    engine: "ENGINE_B",
    language: "en-us",
    speed: 1.0,
    text: "Precision storytelling balances natural cadence with warm vocal depth across every acoustic checkpoint.",
  },
  {
    id: "engine-b-hindi",
    label: "Vaani Hindi Warm v1",
    voiceId: "vaani_hindi_warm_v1",
    engine: "ENGINE_B",
    language: "hi",
    speed: 1.0,
    text: "वाणी का फाइन-ट्यून किया गया इंजन स्वाभाविक उच्चारण और स्टूडियो जैसी स्पष्टता प्रदान करता है।",
  },
];

export interface LanguageMetadata {
  code: string;
  label: string;
  sampleText: string;
}

export const MATRIX_LANGUAGES: readonly LanguageMetadata[] = [
  {
    code: "en-us",
    label: "EN-US · English (US)",
    sampleText: "Form follows acoustic function across every studio syllable.",
  },
  {
    code: "en-gb",
    label: "EN-GB · English (UK)",
    sampleText: "Quiet studios reveal subtle phrasing details across every sentence.",
  },
  {
    code: "hi",
    label: "HI · Hindi",
    sampleText: "नमस्ते, वाणी स्टूडियो में स्पष्ट और स्वाभाविक हिंदी स्वर का अनुभव करें।",
  },
  {
    code: "ja",
    label: "JA · Japanese",
    sampleText: "静かなスタジオから、明瞭で豊かな日本語音声をお届けします。",
  },
  {
    code: "es",
    label: "ES · Spanish",
    sampleText: "Síntesis de voz precisa con claridad editorial y control de ritmo.",
  },
  {
    code: "fr-fr",
    label: "FR-FR · French",
    sampleText: "Une synthèse vocale nette, naturelle et fidèle à chaque nuance.",
  },
  {
    code: "it",
    label: "IT · Italian",
    sampleText: "Chiarezza acustica e intonazione naturale per ogni narrazione.",
  },
  {
    code: "pt-br",
    label: "PT-BR · Portuguese (BR)",
    sampleText: "Vozes expressivas com engenharia acústica de precisão em estúdio.",
  },
  {
    code: "cmn",
    label: "CMN · Mandarin",
    sampleText: "清晰稳定的多语种语音合成，为专业内容创作而生。",
  },
];

export const SEED_CATALOG_VOICES: readonly SeedVoiceDefinition[] = ALL_SEED_VOICES;

export function getPublicAuditionFallbackVoices(): VoiceDto[] {
  return ALL_SEED_VOICES.filter((v) =>
    PUBLIC_AUDITION_VOICE_SLUGS.has(v.slug),
  ).map((v) => ({
    ...v,
    id: v.slug,
  }));
}

export function getSampleTextForLanguage(langCode: string): string {
  const lower = langCode.toLowerCase();
  return (
    MATRIX_LANGUAGES.find((item) => item.code === lower)?.sampleText ??
    "Precision speech synthesis across nine languages at twenty-four kilohertz."
  );
}

export const ENGINE_BASELINE_BENCHMARKS = {
  targetSlug: "vaani-acoustic-v1",
  engineA: {
    spectralDistance: 2.8364,
    mcdProxy: 8.2173,
    loudnessLufs: -18.346,
    snrDb: 35.126,
    rtfLatency: 0.5838,
  },
  engineB: {
    spectralDistance: 1.1449,
    mcdProxy: 5.9986,
    loudnessLufs: -17.721,
    snrDb: 34.344,
    rtfLatency: 0.6337,
  },
  mcdImprovementPct: 27.0,
  spectralImprovementPct: 59.64,
} as const;

export const SPEECH_ENGINE_TS_SNIPPET = `export interface SynthesisRequest {
  text: string;
  voiceId: string;
  modelVersionId?: string;
  language: string;           // en-us, en-gb, hi, ja, es, fr-fr, it, pt-br, cmn
  speed: number;              // 0.5x – 2.0x
  format: "mp3" | "wav";      // 24 kHz output
  blendSpec?: VoiceBlendComponent[];
}

export interface SpeechEngine {
  readonly engineType: "ENGINE_A" | "ENGINE_B";
  readonly modelSlug: string;
  synthesize(request: SynthesisRequest): Promise<SynthesisResult>;
  listVoices(): Promise<VoiceSummary[]>;
  health(): Promise<SpeechEngineHealth>;
}`;

export const FASTAPI_BRIDGE_SNIPPET = `# FastAPI Internal Inference Service (:8100)
# Guarded by x-vaani-internal-key header

POST /internal/synthesize
{
  "text": "The dungeon gate flickers crimson...",
  "voice_id": "am_adam_michael",
  "model_version": "kokoro-82m-v1.0",
  "language": "en-us",
  "speed": 1.06,
  "format": "mp3"
}

-> 200 OK
{
  "storage_key": "public-auditions/aud_...mp3",
  "content_type": "audio/mpeg",
  "duration_ms": 4820,
  "waveform_peaks": [0.18, 0.64, 0.92, ...],
  "sample_rate": 24000
}`;

export const PIPELINE_FLOW_SNIPPET = `1. Web Client -> POST /api/generations (Idempotency-Key + FOR UPDATE quota check)
2. Express API -> PostgreSQL UsageLedger RESERVE + BullMQ audio-generation queue
3. Worker      -> POST :8100/internal/synthesize (Engine A ONNX or Engine B Checkpoint)
4. Inference   -> 24 kHz synthesis + peak extraction -> Private MinIO S3 bucket
5. Worker      -> PostgreSQL SETTLE usage + COMPLETED Generation (or REFUND on failure)
6. Browser     -> Authenticated HTTP 206 Range stream via GET /api/generations/:id/audio`;
