import { z } from "zod";
import { ApprovalStatusSchema, ConsentStatusSchema } from "./common.js";

export const ConsentRecordSchema = z.object({
  recordId: z.string().min(1),
  datasetName: z.string().min(1),
  datasetVersion: z.string().min(1),
  speakerId: z.string().min(1),
  speakerDisplayName: z.string().min(1),
  consentGranted: z.boolean(),
  grantedAt: z.string().datetime(),
  license: z.string().min(1),
  permittedUses: z.array(z.string().min(1)).min(1),
  prohibitedUses: z.array(z.string().min(1)).default([]),
  revocationContact: z.string().email().optional(),
  signatureHash: z.string().min(16),
  storageKey: z.string().min(1).optional(),
});
export type ConsentRecord = z.infer<typeof ConsentRecordSchema>;

export const DatasetManifestItemSchema = z.object({
  clipId: z.string().min(1),
  audioPath: z.string().min(1),
  transcript: z.string().min(1),
  language: z.string().min(2).max(16),
  speakerId: z.string().min(1),
  durationSec: z.number().positive(),
  sampleRateHz: z.number().int().positive(),
  split: z.enum(["train", "val", "test"]),
  snrDb: z.number().optional(),
});
export type DatasetManifestItem = z.infer<typeof DatasetManifestItemSchema>;

export const DatasetManifestSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  license: z.string().min(1),
  consentStatus: ConsentStatusSchema,
  consentRecordKey: z.string().min(1),
  storageKey: z.string().min(1),
  clipCount: z.number().int().nonnegative(),
  totalDurationSec: z.number().nonnegative(),
  sampleRateHz: z.number().int().positive().default(24000),
  languages: z.array(z.string().min(2)).min(1),
  splits: z.object({
    train: z.number().int().nonnegative(),
    val: z.number().int().nonnegative(),
    test: z.number().int().nonnegative(),
  }),
  items: z.array(DatasetManifestItemSchema).default([]),
});
export type DatasetManifest = z.infer<typeof DatasetManifestSchema>;

export const TrainingPromptSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  language: z.string().min(2).max(16),
});
export type TrainingPrompt = z.infer<typeof TrainingPromptSchema>;

export const TrainingRunConfigSchema = z.object({
  runName: z.string().min(1).max(128),
  datasetName: z.string().min(1),
  datasetVersion: z.string().min(1).default("1.0.0"),
  baseModel: z.string().min(1).default("kokoro-82m-v1.0"),
  baseVoice: z.string().min(1).default("am_adam"),
  targetSlug: z.string().min(1).max(128),
  displayName: z.string().min(1).max(128),
  targetLanguage: z.string().min(2).max(16).default("en-us"),
  seed: z.number().int().min(0).default(42),
  epochs: z.number().int().min(1).max(500).default(40),
  learningRate: z.number().positive().max(1).default(0.025),
  batchSize: z.number().int().min(1).max(256).default(8),
  styleRegularization: z.number().nonnegative().default(0.01),
  spectralTargetWeight: z.number().nonnegative().default(0.5),
  device: z.enum(["cpu", "mps", "cuda"]).default("cpu"),
  samplePrompts: z.array(TrainingPromptSchema).default([]),
});
export type TrainingRunConfig = z.infer<typeof TrainingRunConfigSchema>;

export const TrainingEpochMetricSchema = z.object({
  epoch: z.number().int().positive(),
  trainLoss: z.number().nonnegative(),
  valLoss: z.number().nonnegative(),
});
export type TrainingEpochMetric = z.infer<typeof TrainingEpochMetricSchema>;

export const AcousticEvalSummarySchema = z.object({
  spectralDistance: z.number().nonnegative(),
  mcdProxy: z.number().nonnegative(),
  loudnessLufs: z.number(),
  rmsDb: z.number(),
  snrDb: z.number(),
  rtfLatency: z.number().nonnegative(),
});
export type AcousticEvalSummary = z.infer<typeof AcousticEvalSummarySchema>;

export const TrainingMetricsSchema = z.object({
  epochsCompleted: z.number().int().nonnegative(),
  finalTrainLoss: z.number().nonnegative(),
  finalValLoss: z.number().nonnegative(),
  lossHistory: z.array(TrainingEpochMetricSchema).default([]),
  mcdProxy: z.number().nonnegative(),
  spectralDistance: z.number().nonnegative(),
  loudnessLufs: z.number(),
  rmsDb: z.number(),
  snrDb: z.number(),
  rtfLatency: z.number().nonnegative(),
  durationSec: z.number().nonnegative(),
  baselineComparison: z
    .object({
      engineA: AcousticEvalSummarySchema,
      engineB: AcousticEvalSummarySchema,
      mcdImprovementPct: z.number(),
    })
    .optional(),
});
export type TrainingMetrics = z.infer<typeof TrainingMetricsSchema>;

export const AcousticEqProfileSchema = z.object({
  freq_hz: z.array(z.number().positive()).optional(),
  gains_db: z.array(z.number().min(-12).max(12)).optional(),
  speed_multiplier: z.number().min(0.5).max(2.0).default(1.0),
  pitch_shift_semitones: z.number().min(-12).max(12).default(0),
  target_lufs: z.number().min(-30).max(-6).default(-16),
  output_gain_db: z.number().min(-12).max(12).default(0),
  lowShelfDb: z.number().min(-12).max(12).optional(),
  presenceDb: z.number().min(-12).max(12).optional(),
  highShelfDb: z.number().min(-12).max(12).optional(),
  warmthTilt: z.number().min(-1).max(1).optional(),
});
export type AcousticEqProfile = z.infer<typeof AcousticEqProfileSchema>;

export const EngineBCheckpointBundleSchema = z.object({
  format_version: z.literal("vaani-engine-b-v1").default("vaani-engine-b-v1"),
  model_slug: z.string().min(1),
  voice_slug: z.string().min(1),
  base_model: z.string().min(1),
  base_voice: z.string().min(1),
  blend_voices: z
    .array(z.object({ voice_id: z.string(), weight: z.number() }))
    .default([]),
  language: z.string().min(2).max(16),
  supported_languages: z.array(z.string().min(2)).min(1),
  sample_rate: z.number().int().positive().default(24000),
  weights_file: z.string().default("weights.npz"),
  acoustic_eq: AcousticEqProfileSchema,
  checksum_sha256: z.string().min(16).optional(),
});
export type EngineBCheckpointBundle = z.infer<
  typeof EngineBCheckpointBundleSchema
>;

export const TrainingPipelineOutputSchema = z.object({
  runId: z.string().min(1),
  targetSlug: z.string().min(1),
  outputStorageKey: z.string().min(1),
  checksumSha256: z.string().min(16),
  sampleAudioKeys: z.array(z.string().min(1)),
  metrics: TrainingMetricsSchema,
  approvalStatus: ApprovalStatusSchema.default("PENDING"),
});
export type TrainingPipelineOutput = z.infer<
  typeof TrainingPipelineOutputSchema
>;
