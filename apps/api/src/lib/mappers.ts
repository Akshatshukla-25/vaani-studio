import type {
  AuditEvent,
  Cast,
  Dataset,
  Generation,
  ModelVersion,
  Project,
  Subscription,
  TrainingRun,
  UsageLedger,
  User,
  Voice,
} from "@vaani/database";
import type {
  AdminAuditEventDto,
  AdminDatasetDto,
  AdminTrainingRunDto,
  CastDto,
  GenerationDto,
  ModelVersionDto,
  ProjectDto,
  SubscriptionDto,
  UsageLedgerEntryDto,
  UserProfileDto,
  VoiceDto,
} from "@vaani/contracts";

export function toUserDto(user: User): UserProfileDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    imageUrl: user.imageUrl,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toSubscriptionDto(
  sub: Subscription | null,
): SubscriptionDto | null {
  if (!sub) return null;
  return {
    id: sub.id,
    plan: sub.plan,
    status: sub.status,
    monthlyCharQuota: sub.monthlyCharQuota,
  };
}

export function toModelDto(model: ModelVersion): ModelVersionDto {
  return {
    id: model.id,
    slug: model.slug,
    engineType: model.engineType,
    baseModel: model.baseModel,
    version: model.version,
    displayName: model.displayName,
    description: model.description,
    supportedLanguages: model.supportedLanguages,
    status: model.status,
    storageKey: model.storageKey,
    checksumSha256: model.checksumSha256,
    metrics:
      typeof model.metrics === "object" && model.metrics !== null
        ? (model.metrics as Record<string, unknown>)
        : {},
    trainingRunId: model.trainingRunId,
    createdAt: model.createdAt.toISOString(),
    updatedAt: model.updatedAt.toISOString(),
  };
}

export function toVoiceDto(voice: Voice): VoiceDto {
  const gender =
    voice.gender === "FEMALE" ||
    voice.gender === "MALE" ||
    voice.gender === "NEUTRAL"
      ? voice.gender
      : "NEUTRAL";

  return {
    id: voice.id,
    slug: voice.slug,
    name: voice.name,
    displayName: voice.displayName,
    engine: voice.engine,
    language: voice.language,
    gender,
    style: voice.style,
    blendSpec: Array.isArray(voice.blendSpec)
      ? (voice.blendSpec as VoiceDto["blendSpec"])
      : null,
    license: voice.license,
    isFeatured: voice.isFeatured,
    isActive: voice.isActive,
    createdAt: voice.createdAt.toISOString(),
    updatedAt: voice.updatedAt.toISOString(),
  };
}

export function toProjectDto(project: Project): ProjectDto {
  return {
    id: project.id,
    ownerId: project.ownerId,
    name: project.name,
    description: project.description,
    scriptText: project.scriptText,
    defaultVoiceId: project.defaultVoiceId,
    defaultModelVersionId: project.defaultModelVersionId,
    castConfig:
      typeof project.castConfig === "object" && project.castConfig !== null
        ? (project.castConfig as ProjectDto["castConfig"])
        : {},
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

export function toCastDto(cast: Cast): CastDto {
  return {
    id: cast.id,
    projectId: cast.projectId,
    name: cast.name,
    narratorConfig:
      typeof cast.narratorConfig === "object" && cast.narratorConfig !== null
        ? (cast.narratorConfig as CastDto["narratorConfig"])
        : {},
    characters: Array.isArray(cast.characters)
      ? (cast.characters as CastDto["characters"])
      : [],
    createdAt: cast.createdAt.toISOString(),
    updatedAt: cast.updatedAt.toISOString(),
  };
}

export function toGenerationDto(gen: Generation): GenerationDto {
  const format = gen.format === "wav" ? "wav" : "mp3";
  const contentType =
    gen.contentType === "audio/wav" || gen.contentType === "audio/mpeg"
      ? gen.contentType
      : null;

  return {
    id: gen.id,
    userId: gen.userId,
    projectId: gen.projectId,
    voiceId: gen.voiceId,
    modelVersionId: gen.modelVersionId,
    text: gen.text,
    language: gen.language,
    speed: gen.speed,
    format,
    status: gen.status,
    storageKey: gen.storageKey,
    contentType,
    durationMs: gen.durationMs,
    waveformPeaks: Array.isArray(gen.waveformPeaks)
      ? (gen.waveformPeaks as number[])
      : null,
    errorMessage: gen.errorMessage,
    idempotencyKey: gen.idempotencyKey,
    audioUrl:
      gen.status === "COMPLETED" && gen.storageKey
        ? `/api/generations/${gen.id}/audio`
        : null,
    createdAt: gen.createdAt.toISOString(),
    updatedAt: gen.updatedAt.toISOString(),
    completedAt: gen.completedAt ? gen.completedAt.toISOString() : null,
  };
}

export function toUsageLedgerDto(entry: UsageLedger): UsageLedgerEntryDto {
  return {
    id: entry.id,
    userId: entry.userId,
    generationId: entry.generationId,
    kind: entry.kind,
    characters: entry.characters,
    computeMs: entry.computeMs,
    costMicrocents: entry.costMicrocents,
    note: entry.note,
    createdAt: entry.createdAt.toISOString(),
  };
}

export function toDatasetDto(dataset: Dataset): AdminDatasetDto {
  return {
    id: dataset.id,
    name: dataset.name,
    version: dataset.version,
    license: dataset.license,
    consentStatus: dataset.consentStatus,
    consentRecordKey: dataset.consentRecordKey,
    storageKey: dataset.storageKey,
    clipCount: dataset.clipCount,
    totalDurationSec: dataset.totalDurationSec,
    languages: dataset.languages,
    createdAt: dataset.createdAt.toISOString(),
    updatedAt: dataset.updatedAt.toISOString(),
  };
}

export function toTrainingRunDto(run: TrainingRun): AdminTrainingRunDto {
  return {
    id: run.id,
    datasetId: run.datasetId,
    baseModel: run.baseModel,
    config:
      typeof run.config === "object" && run.config !== null
        ? (run.config as Record<string, unknown>)
        : {},
    seed: run.seed,
    status: run.status,
    metrics:
      typeof run.metrics === "object" && run.metrics !== null
        ? (run.metrics as Record<string, unknown>)
        : {},
    sampleAudioKeys: Array.isArray(run.sampleAudioKeys)
      ? (run.sampleAudioKeys as string[])
      : [],
    outputStorageKey: run.outputStorageKey,
    checksumSha256: run.checksumSha256,
    approvalStatus: run.approvalStatus,
    createdById: run.createdById,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    completedAt: run.completedAt ? run.completedAt.toISOString() : null,
  };
}

export function toAuditEventDto(event: AuditEvent): AdminAuditEventDto {
  return {
    id: event.id,
    actorId: event.actorId,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId,
    metadata:
      typeof event.metadata === "object" && event.metadata !== null
        ? (event.metadata as Record<string, unknown>)
        : {},
    ipAddress: event.ipAddress,
    createdAt: event.createdAt.toISOString(),
  };
}
