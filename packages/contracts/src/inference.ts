import { z } from "zod";
import {
  AudioContentTypeSchema,
  AudioFormatSchema,
  EngineTypeSchema,
} from "./common.js";
import {
  SynthesisResultSchema,
  VoiceBlendComponentSchema,
  type SynthesisRequest,
  type SynthesisResult,
} from "./speech.js";

export const INTERNAL_API_KEY_HEADER = "x-vaani-internal-key";

export const InferenceHealthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.string().default("vaani-inference"),
  kokoroLoaded: z.boolean().optional(),
  kokoro_loaded: z.boolean().optional(),
  loadedModels: z.array(z.string()).optional(),
  loaded_models: z.array(z.string()).optional(),
  device: z.string().optional(),
  version: z.string().optional(),
  voicesCount: z.number().int().nonnegative().optional(),
  voices_count: z.number().int().nonnegative().optional(),
  modelsCount: z.number().int().nonnegative().optional(),
  models_count: z.number().int().nonnegative().optional(),
  s3Configured: z.boolean().optional(),
  s3_configured: z.boolean().optional(),
  maxConcurrency: z.number().int().positive().optional(),
  max_concurrency: z.number().int().positive().optional(),
});
export type InferenceHealthResponse = z.infer<
  typeof InferenceHealthResponseSchema
>;

export const InternalSynthesizeRequestSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  voiceId: z.string().min(1).max(128),
  modelVersion: z.string().min(1).max(128).default("kokoro-82m-v1.0"),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  format: AudioFormatSchema.default("mp3"),
  blendSpec: z.array(VoiceBlendComponentSchema).min(2).max(6).optional(),
  generationId: z.string().min(1).max(128).optional(),
});
export type InternalSynthesizeRequest = z.infer<
  typeof InternalSynthesizeRequestSchema
>;

export const InternalSynthesizePythonRequestSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  voice_id: z.string().min(1).max(128),
  model_version: z.string().min(1).max(128).default("kokoro-82m-v1.0"),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  format: AudioFormatSchema.default("mp3"),
  blend_spec: z.array(VoiceBlendComponentSchema).min(2).max(6).optional(),
  generation_id: z.string().min(1).max(128).optional(),
});
export type InternalSynthesizePythonRequest = z.infer<
  typeof InternalSynthesizePythonRequestSchema
>;

export function toPythonSynthesizeRequest(
  req: Pick<
    SynthesisRequest,
    "text" | "voiceId" | "language" | "speed" | "format" | "blendSpec" | "generationId"
  > & { modelVersion?: string },
): InternalSynthesizePythonRequest {
  return {
    text: req.text,
    voice_id: req.voiceId,
    model_version: req.modelVersion ?? "kokoro-82m-v1.0",
    language: req.language ?? "en-us",
    speed: req.speed ?? 1.0,
    format: req.format ?? "mp3",
    blend_spec: req.blendSpec,
    generation_id: req.generationId,
  };
}

export const InternalSynthesizePythonResponseSchema = z.object({
  storage_key: z.string().min(1),
  content_type: AudioContentTypeSchema,
  duration_ms: z.number().int().nonnegative(),
  waveform_peaks: z.array(z.number().min(0).max(1)).min(1).max(256),
  model_version: z.string().min(1).optional(),
  voice_id: z.string().min(1).optional(),
  language: z.string().min(2).optional(),
  sample_rate: z.number().int().positive().optional(),
  size_bytes: z.number().int().nonnegative().optional(),
  processing_ms: z.number().int().nonnegative().optional(),
});
export type InternalSynthesizePythonResponse = z.infer<
  typeof InternalSynthesizePythonResponseSchema
>;

export const InternalSynthesizeResponseWireSchema = z.union([
  SynthesisResultSchema,
  InternalSynthesizePythonResponseSchema,
]);

export function normalizeInferenceSynthesizeResponse(
  raw: unknown,
): SynthesisResult {
  const parsed = InternalSynthesizeResponseWireSchema.parse(raw);
  if ("storageKey" in parsed) {
    return parsed;
  }
  return {
    storageKey: parsed.storage_key,
    contentType: parsed.content_type,
    durationMs: parsed.duration_ms,
    waveformPeaks: parsed.waveform_peaks,
    modelVersion: parsed.model_version,
    processingMs: parsed.processing_ms,
  };
}

export const InternalVoiceDescriptorSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  displayName: z.string().min(1).optional(),
  display_name: z.string().min(1).optional(),
  engine: z.string().min(1),
  language: z.string().min(2),
  gender: z.string().min(1),
  style: z.string().min(1),
  blendSpec: z.array(VoiceBlendComponentSchema).nullable().optional(),
  blend_spec: z.array(VoiceBlendComponentSchema).nullable().optional(),
  available: z.boolean().optional(),
});
export type InternalVoiceDescriptor = z.infer<
  typeof InternalVoiceDescriptorSchema
>;

export const InternalVoicesResponseSchema = z.object({
  voices: z.array(InternalVoiceDescriptorSchema),
  total: z.number().int().nonnegative().optional(),
});
export type InternalVoicesResponse = z.infer<
  typeof InternalVoicesResponseSchema
>;

export const InternalModelDescriptorSchema = z.object({
  slug: z.string().min(1),
  engineType: EngineTypeSchema.optional(),
  engine_type: EngineTypeSchema.optional(),
  baseModel: z.string().optional(),
  base_model: z.string().optional(),
  version: z.string().min(1),
  status: z.string().min(1),
  supportedLanguages: z.array(z.string()).optional(),
  supported_languages: z.array(z.string()).optional(),
  storageKey: z.string().nullable().optional(),
  storage_key: z.string().nullable().optional(),
});
export type InternalModelDescriptor = z.infer<
  typeof InternalModelDescriptorSchema
>;

export const InternalModelsResponseSchema = z.object({
  models: z.array(InternalModelDescriptorSchema),
});
export type InternalModelsResponse = z.infer<
  typeof InternalModelsResponseSchema
>;

export const InternalRegisterModelRequestSchema = z.object({
  slug: z.string().min(1).max(128),
  voiceSlug: z.string().min(1).max(128).optional(),
  voice_slug: z.string().min(1).max(128).optional(),
  storageKey: z.string().min(1).optional(),
  storage_key: z.string().min(1).optional(),
  baseVoice: z.string().min(1).optional(),
  base_voice: z.string().min(1).optional(),
  checksumSha256: z.string().min(16).optional(),
  checksum_sha256: z.string().min(16).optional(),
  language: z.string().min(2).max(16).optional(),
  styleParams: z.record(z.unknown()).optional(),
  style_params: z.record(z.unknown()).optional(),
});
export type InternalRegisterModelRequest = z.infer<
  typeof InternalRegisterModelRequestSchema
>;

export const InternalRegisterModelResponseSchema = z.object({
  registered: z.boolean(),
  slug: z.string().min(1),
  engineType: EngineTypeSchema.default("ENGINE_B"),
});
export type InternalRegisterModelResponse = z.infer<
  typeof InternalRegisterModelResponseSchema
>;
