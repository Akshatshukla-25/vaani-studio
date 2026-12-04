import { z } from "zod";
import {
  AudioContentTypeSchema,
  AudioFormatSchema,
  EngineTypeSchema,
  VoiceGenderSchema,
} from "./common.js";

export const VoiceBlendComponentSchema = z.object({
  voiceId: z.string().min(1).max(64),
  weight: z.number().positive().max(1),
});
export type VoiceBlendComponent = z.infer<typeof VoiceBlendComponentSchema>;

export const VoiceBlendSpecSchema = z
  .array(VoiceBlendComponentSchema)
  .min(2)
  .max(6)
  .refine(
    (items) => {
      const sum = items.reduce((acc, item) => acc + item.weight, 0);
      return Math.abs(sum - 1) <= 0.05;
    },
    { message: "Voice blend weights must sum to approximately 1.0" },
  );
export type VoiceBlendSpec = z.infer<typeof VoiceBlendSpecSchema>;

export const VoiceSummarySchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  displayName: z.string().min(1),
  engine: EngineTypeSchema,
  language: z.string().min(2).max(16),
  gender: VoiceGenderSchema,
  style: z.string().min(1),
  blendSpec: z.array(VoiceBlendComponentSchema).nullable().optional(),
  license: z.string().min(1),
  isFeatured: z.boolean(),
  isActive: z.boolean(),
});
export type VoiceSummary = z.infer<typeof VoiceSummarySchema>;

export const SynthesisRequestSchema = z.object({
  text: z.string().trim().min(1).max(5000),
  voiceId: z.string().min(1).max(128),
  modelVersionId: z.string().min(1).max(128).optional(),
  modelSlug: z.string().min(1).max(128).optional(),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  format: AudioFormatSchema.default("mp3"),
  blendSpec: VoiceBlendSpecSchema.optional(),
  generationId: z.string().min(1).max(128).optional(),
  projectId: z.string().min(1).max(128).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type SynthesisRequest = z.infer<typeof SynthesisRequestSchema>;

export const SynthesisResultSchema = z.object({
  storageKey: z.string().min(1),
  contentType: AudioContentTypeSchema,
  durationMs: z.number().int().nonnegative(),
  waveformPeaks: z.array(z.number().min(0).max(1)).min(1).max(256),
  modelVersion: z.string().min(1).optional(),
  processingMs: z.number().int().nonnegative().optional(),
});
export type SynthesisResult = z.infer<typeof SynthesisResultSchema>;

export interface SpeechEngineHealth {
  ok: boolean;
  engine: z.infer<typeof EngineTypeSchema>;
  modelSlug: string;
  details?: Record<string, unknown>;
}

/**
 * Unified abstraction implemented by Engine A (Kokoro-82M) and Engine B
 * (Vaani Fine-Tuned Acoustic Checkpoints) providers.
 */
export interface SpeechEngine {
  readonly engineType: z.infer<typeof EngineTypeSchema>;
  readonly modelSlug: string;
  synthesize(request: SynthesisRequest): Promise<SynthesisResult>;
  listVoices(): Promise<VoiceSummary[]>;
  health(): Promise<SpeechEngineHealth>;
}
