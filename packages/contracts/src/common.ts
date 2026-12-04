import { z } from "zod";

export const EngineTypeSchema = z.enum(["ENGINE_A", "ENGINE_B"]);
export type EngineType = z.infer<typeof EngineTypeSchema>;

export const UserRoleSchema = z.enum(["USER", "ADMIN"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const VoiceGenderSchema = z.enum(["FEMALE", "MALE", "NEUTRAL"]);
export type VoiceGender = z.infer<typeof VoiceGenderSchema>;

export const AudioFormatSchema = z.enum(["wav", "mp3"]);
export type AudioFormat = z.infer<typeof AudioFormatSchema>;

export const AudioContentTypeSchema = z.enum(["audio/wav", "audio/mpeg"]);
export type AudioContentType = z.infer<typeof AudioContentTypeSchema>;

export const ModelStatusSchema = z.enum([
  "DRAFT",
  "EVALUATING",
  "APPROVED",
  "DEPLOYED",
  "ARCHIVED",
]);
export type ModelStatus = z.infer<typeof ModelStatusSchema>;

export const GenerationStatusSchema = z.enum([
  "QUEUED",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
]);
export type GenerationStatus = z.infer<typeof GenerationStatusSchema>;

export const UsageLedgerKindSchema = z.enum([
  "RESERVE",
  "SETTLE",
  "REFUND",
  "GRANT",
]);
export type UsageLedgerKind = z.infer<typeof UsageLedgerKindSchema>;

export const ConsentStatusSchema = z.enum(["PENDING", "VERIFIED", "REVOKED"]);
export type ConsentStatus = z.infer<typeof ConsentStatusSchema>;

export const TrainingStatusSchema = z.enum([
  "QUEUED",
  "RUNNING",
  "EVALUATING",
  "COMPLETED",
  "FAILED",
]);
export type TrainingStatus = z.infer<typeof TrainingStatusSchema>;

export const ApprovalStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED"]);
export type ApprovalStatus = z.infer<typeof ApprovalStatusSchema>;

export const SubscriptionPlanSchema = z.enum([
  "FREE",
  "CREATOR",
  "ENTERPRISE",
]);
export type SubscriptionPlan = z.infer<typeof SubscriptionPlanSchema>;

export const SubscriptionStatusSchema = z.enum([
  "ACTIVE",
  "PAST_DUE",
  "CANCELLED",
  "TRIALING",
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;

export const SupportedLanguageCodeSchema = z.enum([
  "en-us",
  "en-gb",
  "es",
  "fr-fr",
  "hi",
  "it",
  "ja",
  "pt-br",
  "cmn",
]);
export type SupportedLanguageCode = z.infer<typeof SupportedLanguageCodeSchema>;

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).optional(),
  offset: z.coerce.number().int().min(0).default(0),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export function formatToContentType(format: AudioFormat): AudioContentType {
  return format === "wav" ? "audio/wav" : "audio/mpeg";
}
