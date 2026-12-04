import { z } from "zod";
import {
  ApprovalStatusSchema,
  AudioContentTypeSchema,
  AudioFormatSchema,
  ConsentStatusSchema,
  EngineTypeSchema,
  GenerationStatusSchema,
  ModelStatusSchema,
  PaginationQuerySchema,
  SubscriptionPlanSchema,
  SubscriptionStatusSchema,
  TrainingStatusSchema,
  UsageLedgerKindSchema,
  UserRoleSchema,
} from "./common.js";
import { VoiceBlendComponentSchema, VoiceSummarySchema } from "./speech.js";
import { TrainingMetricsSchema, TrainingRunConfigSchema } from "./training.js";

// ============================================================================
// /api/me & Auth DTOs
// ============================================================================

export const UserProfileDtoSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string().nullable(),
  imageUrl: z.string().nullable(),
  role: UserRoleSchema,
  createdAt: z.string().datetime(),
});
export type UserProfileDto = z.infer<typeof UserProfileDtoSchema>;

export const SubscriptionDtoSchema = z.object({
  id: z.string(),
  plan: SubscriptionPlanSchema,
  status: SubscriptionStatusSchema,
  monthlyCharQuota: z.number().int().nonnegative(),
});
export type SubscriptionDto = z.infer<typeof SubscriptionDtoSchema>;

export const UsageBalanceDtoSchema = z.object({
  monthlyCharQuota: z.number().int().nonnegative(),
  grantedChars: z.number().int().nonnegative(),
  usedChars: z.number().int().nonnegative(),
  reservedChars: z.number().int().nonnegative(),
  remainingChars: z.number().int().nonnegative(),
});
export type UsageBalanceDto = z.infer<typeof UsageBalanceDtoSchema>;

export const MeResponseSchema = z.object({
  user: UserProfileDtoSchema,
  subscription: SubscriptionDtoSchema.nullable(),
  usage: UsageBalanceDtoSchema,
  authMode: z.enum(["oauth", "dev_bypass"]),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const DevLoginRequestSchema = z.object({
  email: z.string().email().default("creator@vaani.studio"),
  role: UserRoleSchema.optional(),
});
export type DevLoginRequest = z.infer<typeof DevLoginRequestSchema>;

// ============================================================================
// /api/models DTOs
// ============================================================================

export const ModelVersionDtoSchema = z.object({
  id: z.string(),
  slug: z.string(),
  engineType: EngineTypeSchema,
  baseModel: z.string(),
  version: z.string(),
  displayName: z.string(),
  description: z.string().nullable(),
  supportedLanguages: z.array(z.string()),
  status: ModelStatusSchema,
  storageKey: z.string().nullable(),
  checksumSha256: z.string().nullable(),
  metrics: z.record(z.unknown()),
  trainingRunId: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ModelVersionDto = z.infer<typeof ModelVersionDtoSchema>;

export const ListModelsQuerySchema = z.object({
  engineType: EngineTypeSchema.optional(),
  status: ModelStatusSchema.optional(),
  includeAll: z.coerce.boolean().default(false),
});
export type ListModelsQuery = z.infer<typeof ListModelsQuerySchema>;

export const ListModelsResponseSchema = z.object({
  models: z.array(ModelVersionDtoSchema),
});
export type ListModelsResponse = z.infer<typeof ListModelsResponseSchema>;

// ============================================================================
// /api/voices DTOs
// ============================================================================

export const VoiceDtoSchema = VoiceSummarySchema.extend({
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});
export type VoiceDto = z.infer<typeof VoiceDtoSchema>;

export const ListVoicesQuerySchema = z.object({
  engine: EngineTypeSchema.optional(),
  language: z.string().optional(),
  featuredOnly: z.coerce.boolean().optional(),
  search: z.string().max(100).optional(),
});
export type ListVoicesQuery = z.infer<typeof ListVoicesQuerySchema>;

export const ListVoicesResponseSchema = z.object({
  voices: z.array(VoiceDtoSchema),
  total: z.number().int().nonnegative(),
});
export type ListVoicesResponse = z.infer<typeof ListVoicesResponseSchema>;

// ============================================================================
// /api/projects & /api/casts DTOs
// ============================================================================

export const CastCharacterProfileSchema = z.object({
  name: z.string().min(1).max(80),
  voiceId: z.string().min(1),
  engine: EngineTypeSchema.default("ENGINE_A"),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  styleNote: z.string().max(240).optional(),
});
export type CastCharacterProfile = z.infer<typeof CastCharacterProfileSchema>;

export const NarratorConfigSchema = z.object({
  voiceId: z.string().min(1).default("am_adam_michael"),
  modelSlug: z.string().min(1).default("kokoro-82m-v1.0"),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.05),
});
export type NarratorConfig = z.infer<typeof NarratorConfigSchema>;

export const ProjectCastConfigSchema = z.object({
  narrator: NarratorConfigSchema.optional(),
  characters: z.array(CastCharacterProfileSchema).default([]),
});
export type ProjectCastConfig = z.infer<typeof ProjectCastConfigSchema>;

export const ProjectDtoSchema = z.object({
  id: z.string(),
  ownerId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  scriptText: z.string(),
  defaultVoiceId: z.string().nullable(),
  defaultModelVersionId: z.string().nullable(),
  castConfig: ProjectCastConfigSchema.or(z.record(z.unknown())),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectDto = z.infer<typeof ProjectDtoSchema>;

export const CreateProjectRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(1000).optional(),
  scriptText: z.string().max(50000).default(""),
  defaultVoiceId: z.string().min(1).optional(),
  defaultModelVersionId: z.string().min(1).optional(),
  castConfig: ProjectCastConfigSchema.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const UpdateProjectRequestSchema = CreateProjectRequestSchema.partial();
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;

export const ListProjectsResponseSchema = z.object({
  projects: z.array(ProjectDtoSchema),
  total: z.number().int().nonnegative(),
});
export type ListProjectsResponse = z.infer<typeof ListProjectsResponseSchema>;

export const CastDtoSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  narratorConfig: NarratorConfigSchema.or(z.record(z.unknown())),
  characters: z.array(CastCharacterProfileSchema).or(z.array(z.unknown())),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type CastDto = z.infer<typeof CastDtoSchema>;

export const CreateCastRequestSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
  narratorConfig: NarratorConfigSchema,
  characters: z.array(CastCharacterProfileSchema).default([]),
});
export type CreateCastRequest = z.infer<typeof CreateCastRequestSchema>;

export const UpdateCastRequestSchema = CreateCastRequestSchema.omit({
  projectId: true,
}).partial();
export type UpdateCastRequest = z.infer<typeof UpdateCastRequestSchema>;

export const ListCastsResponseSchema = z.object({
  casts: z.array(CastDtoSchema),
});
export type ListCastsResponse = z.infer<typeof ListCastsResponseSchema>;

// ============================================================================
// /api/generations DTOs
// ============================================================================

export const CreateGenerationRequestSchema = z.object({
  projectId: z.string().min(1).optional(),
  voiceId: z.string().min(1),
  modelVersionId: z.string().min(1),
  text: z.string().trim().min(1).max(5000),
  language: z.string().min(2).max(16).default("en-us"),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  format: AudioFormatSchema.default("mp3"),
  blendSpec: z.array(VoiceBlendComponentSchema).min(2).max(6).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type CreateGenerationRequest = z.infer<
  typeof CreateGenerationRequestSchema
>;

export const GenerationDtoSchema = z.object({
  id: z.string(),
  userId: z.string(),
  projectId: z.string().nullable(),
  voiceId: z.string(),
  modelVersionId: z.string(),
  text: z.string(),
  language: z.string(),
  speed: z.number(),
  format: AudioFormatSchema,
  status: GenerationStatusSchema,
  storageKey: z.string().nullable(),
  contentType: AudioContentTypeSchema.nullable(),
  durationMs: z.number().int().nullable(),
  waveformPeaks: z.array(z.number()).nullable(),
  errorMessage: z.string().nullable(),
  idempotencyKey: z.string(),
  audioUrl: z.string().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
});
export type GenerationDto = z.infer<typeof GenerationDtoSchema>;

export const ListGenerationsQuerySchema = PaginationQuerySchema.extend({
  projectId: z.string().min(1).optional(),
  status: GenerationStatusSchema.optional(),
});
export type ListGenerationsQuery = z.infer<typeof ListGenerationsQuerySchema>;

export const ListGenerationsResponseSchema = z.object({
  generations: z.array(GenerationDtoSchema),
  total: z.number().int().nonnegative(),
});
export type ListGenerationsResponse = z.infer<
  typeof ListGenerationsResponseSchema
>;

export const GenerationDownloadResponseSchema = z.object({
  generationId: z.string(),
  downloadUrl: z.string().url(),
  contentType: AudioContentTypeSchema,
  expiresInSec: z.number().int().positive(),
});
export type GenerationDownloadResponse = z.infer<
  typeof GenerationDownloadResponseSchema
>;

// ============================================================================
// /api/usage & /api/account DTOs
// ============================================================================

export const UsageLedgerEntryDtoSchema = z.object({
  id: z.string(),
  userId: z.string(),
  generationId: z.string().nullable(),
  kind: UsageLedgerKindSchema,
  characters: z.number().int(),
  computeMs: z.number().int(),
  costMicrocents: z.number().int(),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type UsageLedgerEntryDto = z.infer<typeof UsageLedgerEntryDtoSchema>;

export const UsageSummaryResponseSchema = z.object({
  balance: UsageBalanceDtoSchema,
  subscription: SubscriptionDtoSchema.nullable(),
  entries: z.array(UsageLedgerEntryDtoSchema),
});
export type UsageSummaryResponse = z.infer<typeof UsageSummaryResponseSchema>;

export const UpdateAccountRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  imageUrl: z.string().url().nullable().optional(),
});
export type UpdateAccountRequest = z.infer<typeof UpdateAccountRequestSchema>;

export const AccountExportResponseSchema = z.object({
  exportedAt: z.string().datetime(),
  user: UserProfileDtoSchema,
  subscription: SubscriptionDtoSchema.nullable(),
  projects: z.array(ProjectDtoSchema),
  generations: z.array(GenerationDtoSchema),
  usageLedger: z.array(UsageLedgerEntryDtoSchema),
});
export type AccountExportResponse = z.infer<typeof AccountExportResponseSchema>;

export const DeleteAccountResponseSchema = z.object({
  deleted: z.boolean(),
  deletedAt: z.string().datetime(),
});
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;

// ============================================================================
// /api/admin/* DTOs
// ============================================================================

export const AdminDatasetDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  license: z.string(),
  consentStatus: ConsentStatusSchema,
  consentRecordKey: z.string().nullable(),
  storageKey: z.string(),
  clipCount: z.number().int(),
  totalDurationSec: z.number(),
  languages: z.array(z.string()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type AdminDatasetDto = z.infer<typeof AdminDatasetDtoSchema>;

export const CreateDatasetRequestSchema = z.object({
  name: z.string().trim().min(1).max(128),
  version: z.string().trim().min(1).max(32),
  license: z.string().trim().min(1).max(128),
  consentStatus: ConsentStatusSchema.default("PENDING"),
  consentRecordKey: z.string().min(1).optional(),
  storageKey: z.string().min(1),
  clipCount: z.number().int().nonnegative().default(0),
  totalDurationSec: z.number().nonnegative().default(0),
  languages: z.array(z.string().min(2)).min(1),
});
export type CreateDatasetRequest = z.infer<typeof CreateDatasetRequestSchema>;

export const AdminTrainingRunDtoSchema = z.object({
  id: z.string(),
  datasetId: z.string(),
  baseModel: z.string(),
  config: TrainingRunConfigSchema.or(z.record(z.unknown())),
  seed: z.number().int(),
  status: TrainingStatusSchema,
  metrics: TrainingMetricsSchema.or(z.record(z.unknown())),
  sampleAudioKeys: z.array(z.string()).or(z.array(z.unknown())),
  outputStorageKey: z.string().nullable(),
  checksumSha256: z.string().nullable(),
  approvalStatus: ApprovalStatusSchema,
  createdById: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
});
export type AdminTrainingRunDto = z.infer<typeof AdminTrainingRunDtoSchema>;

export const CreateTrainingRunRequestSchema = z.object({
  datasetId: z.string().min(1),
  baseModel: z.string().min(1).default("kokoro-82m-v1.0"),
  config: TrainingRunConfigSchema,
  seed: z.number().int().min(0).default(42),
});
export type CreateTrainingRunRequest = z.infer<
  typeof CreateTrainingRunRequestSchema
>;

export const ApproveTrainingRunRequestSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  deployImmediately: z.boolean().default(false),
  note: z.string().max(500).optional(),
});
export type ApproveTrainingRunRequest = z.infer<
  typeof ApproveTrainingRunRequestSchema
>;

export const AdminModelActionRequestSchema = z.object({
  status: ModelStatusSchema,
  note: z.string().max(500).optional(),
});
export type AdminModelActionRequest = z.infer<
  typeof AdminModelActionRequestSchema
>;

export const AdminGrantQuotaRequestSchema = z.object({
  userId: z.string().min(1),
  characters: z.number().int().positive().max(50_000_000),
  note: z.string().max(240).optional(),
});
export type AdminGrantQuotaRequest = z.infer<
  typeof AdminGrantQuotaRequestSchema
>;

export const AdminAuditEventDtoSchema = z.object({
  id: z.string(),
  actorId: z.string().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  metadata: z.record(z.unknown()),
  ipAddress: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type AdminAuditEventDto = z.infer<typeof AdminAuditEventDtoSchema>;

export const AdminListAuditEventsResponseSchema = z.object({
  events: z.array(AdminAuditEventDtoSchema),
  total: z.number().int().nonnegative(),
});
export type AdminListAuditEventsResponse = z.infer<
  typeof AdminListAuditEventsResponseSchema
>;

export const AdminUserDtoSchema = UserProfileDtoSchema.extend({
  deletedAt: z.string().datetime().nullable(),
  subscription: SubscriptionDtoSchema.nullable().optional(),
});
export type AdminUserDto = z.infer<typeof AdminUserDtoSchema>;

export const AdminDashboardStatsSchema = z.object({
  totalUsers: z.number().int().nonnegative(),
  totalGenerations: z.number().int().nonnegative(),
  completedGenerations: z.number().int().nonnegative(),
  failedGenerations: z.number().int().nonnegative(),
  activeModels: z.number().int().nonnegative(),
  pendingTrainingApprovals: z.number().int().nonnegative(),
  totalCharactersSettled: z.number().int().nonnegative(),
});
export type AdminDashboardStats = z.infer<typeof AdminDashboardStatsSchema>;
