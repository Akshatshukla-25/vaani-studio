import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import {
  ApproveTrainingRunRequestSchema,
  CreateTrainingRunRequestSchema,
  PaginationQuerySchema,
} from "@vaani/contracts";
import { Prisma, type PrismaClient } from "@vaani/database";
import { HttpError, asyncHandler } from "../errors.js";
import type { InferenceClient } from "../lib/inference.js";
import {
  toAuditEventDto,
  toDatasetDto,
  toModelDto,
  toTrainingRunDto,
  toVoiceDto,
} from "../lib/mappers.js";
import type { QueueManager } from "../lib/queues.js";
import { pipeAudioResponse, type ObjectStorageClient } from "../lib/s3.js";

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SAFE_SAMPLE_FILENAME_RE = /^[a-zA-Z0-9._-]+\.wav$/;
const SHA256_RE = /^[a-fA-F0-9]{64}$/;

const AuditQuerySchema = PaginationQuerySchema.extend({
  action: z.string().min(1).optional(),
  targetType: z.string().min(1).optional(),
  actorId: z.string().min(1).optional(),
});

function inferGenderFromBaseVoice(baseVoice: string): "FEMALE" | "MALE" | "NEUTRAL" {
  const prefix = baseVoice.slice(0, 2).toLowerCase();
  if (["af", "bf", "ef", "ff", "hf", "if", "jf", "pf", "zf"].includes(prefix)) {
    return "FEMALE";
  }
  if (["am", "bm", "em", "hm", "im", "jm", "pm", "zm"].includes(prefix)) {
    return "MALE";
  }
  return "NEUTRAL";
}

function extractRunConfigMetadata(
  rawConfig: unknown,
  fallbackBaseModel: string,
): {
  targetSlug: string;
  voiceSlug: string;
  displayName: string;
  baseModel: string;
  baseVoice: string;
  language: string;
  supportedLanguages: string[];
  version: string;
} {
  const cfg =
    rawConfig && typeof rawConfig === "object"
      ? (rawConfig as Record<string, unknown>)
      : {};

  const targetSlug = String(
    cfg.targetSlug ?? cfg.modelSlug ?? cfg.runName ?? "vaani-engine-b-custom",
  ).trim();
  const voiceSlug = String(
    cfg.voiceSlug ?? targetSlug.replace(/-/g, "_"),
  ).trim();
  const displayName = String(cfg.displayName ?? targetSlug).trim();
  const baseModel = String(cfg.baseModel ?? fallbackBaseModel).trim();
  const baseVoice = String(cfg.baseVoice ?? "am_adam").trim();
  const language = String(
    cfg.targetLanguage ?? cfg.language ?? "en-us",
  ).trim();

  let supportedLanguages: string[] = [language];
  if (Array.isArray(cfg.supportedLanguages) && cfg.supportedLanguages.length > 0) {
    supportedLanguages = cfg.supportedLanguages.map((l) => String(l));
  } else if (language === "en-us") {
    supportedLanguages = ["en-us", "en-gb"];
  }

  const version = String(cfg.version ?? "1.0.0");

  return {
    targetSlug,
    voiceSlug,
    displayName,
    baseModel,
    baseVoice,
    language,
    supportedLanguages,
    version,
  };
}

export function createAdminRouter(deps: {
  prisma: PrismaClient;
  queues: QueueManager;
  storage: ObjectStorageClient;
  inference: InferenceClient;
}): Router {
  const router = Router();
  const { prisma, queues, storage, inference } = deps;

  router.get(
    "/api/admin/datasets",
    asyncHandler(async (_req, res) => {
      const datasets = await prisma.dataset.findMany({
        orderBy: { createdAt: "desc" },
      });
      res.json({ datasets: datasets.map(toDatasetDto) });
    }),
  );

  router.get(
    "/api/admin/training-runs",
    asyncHandler(async (_req, res) => {
      const runs = await prisma.trainingRun.findMany({
        orderBy: { createdAt: "desc" },
      });
      res.json({ trainingRuns: runs.map(toTrainingRunDto) });
    }),
  );

  router.post(
    "/api/admin/training-runs",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const input = CreateTrainingRunRequestSchema.parse(req.body ?? {});

      if (!SAFE_SLUG_RE.test(input.config.targetSlug)) {
        throw new HttpError(
          400,
          "INVALID_TARGET_SLUG",
          "config.targetSlug must match ^[a-z0-9][a-z0-9._-]{1,63}$",
        );
      }
      if (input.config.targetSlug === "kokoro-82m-v1.0") {
        throw new HttpError(
          400,
          "RESERVED_MODEL_SLUG",
          "Cannot train over built-in Engine A model 'kokoro-82m-v1.0'",
        );
      }

      const dataset = await prisma.dataset.findUnique({
        where: { id: input.datasetId },
      });
      if (!dataset) {
        throw new HttpError(404, "DATASET_NOT_FOUND", "Dataset not found");
      }
      if (dataset.consentStatus !== "VERIFIED") {
        throw new HttpError(
          400,
          "DATASET_CONSENT_REQUIRED",
          `Dataset '${dataset.name}' consentStatus is '${dataset.consentStatus}'; VERIFIED is required`,
        );
      }

      const run = await prisma.$transaction(async (trx) => {
        const created = await trx.trainingRun.create({
          data: {
            datasetId: dataset.id,
            baseModel: input.baseModel,
            config: {
              ...input.config,
              datasetName: dataset.name,
              datasetVersion: dataset.version,
              seed: input.seed,
            } as Prisma.InputJsonValue,
            seed: input.seed,
            status: "QUEUED",
            approvalStatus: "PENDING",
            createdById: auth.user.id,
          },
        });

        await trx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "TRAINING_RUN_CREATED",
            targetType: "TrainingRun",
            targetId: created.id,
            metadata: {
              datasetId: dataset.id,
              targetSlug: input.config.targetSlug,
              seed: input.seed,
            },
            ipAddress: req.ip ?? null,
          },
        });

        return created;
      });

      try {
        await queues.enqueueTrainingRun({ trainingRunId: run.id });
      } catch (queueErr) {
        await prisma.trainingRun.update({
          where: { id: run.id },
          data: {
            status: "FAILED",
            metrics: { error: "Failed to enqueue training run" },
          },
        });
        throw new HttpError(
          503,
          "QUEUE_UNAVAILABLE",
          "Failed to enqueue training run job",
          queueErr instanceof Error ? queueErr.message : undefined,
        );
      }

      res.status(201).json(toTrainingRunDto(run));
    }),
  );

  router.get(
    "/api/admin/training-runs/:id",
    asyncHandler(async (req, res) => {
      const id = String(req.params.id ?? "");
      const run = await prisma.trainingRun.findUnique({ where: { id } });
      if (!run) {
        throw new HttpError(
          404,
          "TRAINING_RUN_NOT_FOUND",
          "Training run not found",
        );
      }
      res.json(toTrainingRunDto(run));
    }),
  );

  router.get(
    "/api/admin/training-runs/:id/samples/:filename",
    asyncHandler(async (req, res) => {
      const id = String(req.params.id ?? "");
      const filename = String(req.params.filename ?? "").trim();

      if (!SAFE_SAMPLE_FILENAME_RE.test(filename) || filename.includes("..")) {
        throw new HttpError(
          400,
          "INVALID_SAMPLE_FILENAME",
          "Invalid sample audio filename",
        );
      }

      const run = await prisma.trainingRun.findUnique({ where: { id } });
      if (!run) {
        throw new HttpError(
          404,
          "TRAINING_RUN_NOT_FOUND",
          "Training run not found",
        );
      }

      const keys = Array.isArray(run.sampleAudioKeys)
        ? (run.sampleAudioKeys as unknown[]).map((k) => String(k))
        : [];
      const matchedKey = keys.find(
        (key) => path.posix.basename(key) === filename,
      );
      if (!matchedKey) {
        throw new HttpError(
          404,
          "SAMPLE_NOT_FOUND",
          `Sample '${filename}' is not associated with training run '${id}'`,
        );
      }

      const obj = await storage.getObjectRange(
        matchedKey,
        req.header("range"),
        "audio/wav",
      );
      await pipeAudioResponse(res, obj, {
        filename,
        cacheControl: "private, max-age=300",
      });
    }),
  );

  router.post(
    "/api/admin/training-runs/:id/approve",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");
      const bodyObj =
        req.body && Object.keys(req.body as object).length > 0
          ? req.body
          : { decision: "APPROVED", deployImmediately: false };
      const input = ApproveTrainingRunRequestSchema.parse(bodyObj);

      const run = await prisma.trainingRun.findUnique({ where: { id } });
      if (!run) {
        throw new HttpError(
          404,
          "TRAINING_RUN_NOT_FOUND",
          "Training run not found",
        );
      }

      if (
        run.status !== "COMPLETED" &&
        !(
          run.status === "EVALUATING" &&
          (input.decision === "REJECTED" ||
            (run.outputStorageKey && run.checksumSha256))
        )
      ) {
        throw new HttpError(
          409,
          "TRAINING_RUN_NOT_COMPLETED",
          `Training run must be COMPLETED before approval (current status: ${run.status})`,
        );
      }

      const meta = extractRunConfigMetadata(run.config, run.baseModel);
      if (!SAFE_SLUG_RE.test(meta.targetSlug)) {
        throw new HttpError(
          400,
          "INVALID_MODEL_SLUG",
          `Invalid model slug '${meta.targetSlug}' in training config`,
        );
      }

      const out = await prisma.$transaction(async (trx) => {
        const updatedRun = await trx.trainingRun.update({
          where: { id: run.id },
          data: {
            approvalStatus: input.decision,
          },
        });

        if (input.decision === "REJECTED") {
          await trx.modelVersion.updateMany({
            where: {
              trainingRunId: run.id,
              status: { in: ["DRAFT", "EVALUATING", "APPROVED"] },
            },
            data: { status: "ARCHIVED" },
          });

          await trx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "TRAINING_RUN_REJECTED",
              targetType: "TrainingRun",
              targetId: run.id,
              metadata: {
                targetSlug: meta.targetSlug,
                note: input.note ?? null,
              },
              ipAddress: req.ip ?? null,
            },
          });

          return {
            trainingRun: updatedRun,
            modelVersion: null,
            voice: null,
          };
        }

        const existingModel = await trx.modelVersion.findUnique({
          where: { slug: meta.targetSlug },
        });
        const nextStatus =
          existingModel?.status === "DEPLOYED" &&
          existingModel.trainingRunId === run.id
            ? "DEPLOYED"
            : "APPROVED";

        const modelVersion = await trx.modelVersion.upsert({
          where: { slug: meta.targetSlug },
          update: {
            engineType: "ENGINE_B",
            baseModel: meta.baseModel,
            version: meta.version,
            displayName: meta.displayName,
            supportedLanguages: meta.supportedLanguages,
            status: nextStatus,
            storageKey: run.outputStorageKey,
            checksumSha256: run.checksumSha256,
            metrics: run.metrics as Prisma.InputJsonValue,
            trainingRunId: run.id,
          },
          create: {
            slug: meta.targetSlug,
            engineType: "ENGINE_B",
            baseModel: meta.baseModel,
            version: meta.version,
            displayName: meta.displayName,
            description: `Approved Engine B checkpoint from training run ${run.id}`,
            supportedLanguages: meta.supportedLanguages,
            status: "APPROVED",
            storageKey: run.outputStorageKey,
            checksumSha256: run.checksumSha256,
            metrics: run.metrics as Prisma.InputJsonValue,
            trainingRunId: run.id,
          },
        });

        const existingVoice = await trx.voice.findUnique({
          where: { slug: meta.voiceSlug },
        });

        const voice = await trx.voice.upsert({
          where: { slug: meta.voiceSlug },
          update: {
            name: meta.displayName,
            displayName: meta.displayName,
            engine: "ENGINE_B",
            language: meta.language,
            gender: inferGenderFromBaseVoice(meta.baseVoice),
            style: "Fine-Tuned Studio",
            license: "Vaani-Consent-Verified-1.0",
            isFeatured: true,
            isActive: existingVoice?.isActive ?? false,
          },
          create: {
            slug: meta.voiceSlug,
            name: meta.displayName,
            displayName: meta.displayName,
            engine: "ENGINE_B",
            language: meta.language,
            gender: inferGenderFromBaseVoice(meta.baseVoice),
            style: "Fine-Tuned Studio",
            blendSpec: Prisma.JsonNull,
            license: "Vaani-Consent-Verified-1.0",
            isFeatured: true,
            isActive: false,
          },
        });

        await trx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "TRAINING_RUN_APPROVED",
            targetType: "TrainingRun",
            targetId: run.id,
            metadata: {
              modelVersionId: modelVersion.id,
              modelSlug: modelVersion.slug,
              voiceSlug: voice.slug,
              checksumSha256: run.checksumSha256,
              note: input.note ?? null,
            },
            ipAddress: req.ip ?? null,
          },
        });

        return { trainingRun: updatedRun, modelVersion, voice };
      });

      res.json({
        trainingRun: toTrainingRunDto(out.trainingRun),
        modelVersion: out.modelVersion ? toModelDto(out.modelVersion) : null,
        voice: out.voice ? toVoiceDto(out.voice) : null,
      });
    }),
  );

  router.get(
    "/api/admin/models",
    asyncHandler(async (_req, res) => {
      const models = await prisma.modelVersion.findMany({
        orderBy: [{ engineType: "asc" }, { createdAt: "desc" }],
      });
      res.json({ models: models.map(toModelDto) });
    }),
  );

  router.post(
    "/api/admin/models/:id/deploy",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const idOrSlug = String(req.params.id ?? "");

      const model = await prisma.modelVersion.findFirst({
        where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
        include: { trainingRun: true },
      });
      if (!model) {
        throw new HttpError(404, "MODEL_NOT_FOUND", "ModelVersion not found");
      }

      if (model.engineType === "ENGINE_A") {
        const updated = await prisma.modelVersion.update({
          where: { id: model.id },
          data: { status: "DEPLOYED" },
        });
        await prisma.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "MODEL_DEPLOYED",
            targetType: "ModelVersion",
            targetId: model.id,
            metadata: { slug: model.slug, engineType: "ENGINE_A" },
            ipAddress: req.ip ?? null,
          },
        });
        res.json({
          model: toModelDto(updated),
          voice: null,
          registration: { registered: true, slug: model.slug, engineType: "ENGINE_A" },
        });
        return;
      }

      if (model.status !== "APPROVED" && model.status !== "DEPLOYED") {
        throw new HttpError(
          409,
          "MODEL_NOT_APPROVED",
          `Model '${model.slug}' must be APPROVED before deployment (current status: ${model.status})`,
        );
      }

      if (
        model.trainingRun &&
        model.trainingRun.approvalStatus !== "APPROVED"
      ) {
        throw new HttpError(
          409,
          "TRAINING_RUN_NOT_APPROVED",
          `Linked training run '${model.trainingRun.id}' is not APPROVED`,
        );
      }

      if (
        !model.storageKey ||
        !model.checksumSha256 ||
        !SHA256_RE.test(model.checksumSha256)
      ) {
        throw new HttpError(
          400,
          "MISSING_MODEL_ARTIFACT",
          "Engine B model requires valid storageKey and 64-character checksumSha256 before deployment",
        );
      }

      const meta = extractRunConfigMetadata(
        model.trainingRun?.config,
        model.baseModel,
      );
      const voiceSlug =
        model.trainingRun?.config
          ? meta.voiceSlug
          : model.slug === "vaani-acoustic-v1"
            ? "vaani_editorial_v1"
            : model.slug.replace(/-/g, "_");
      const baseVoice = model.trainingRun?.config ? meta.baseVoice : "am_adam";
      const primaryLang =
        model.supportedLanguages[0] ?? meta.language ?? "en-us";

      const registration = await inference.registerModel({
        slug: model.slug,
        voiceSlug,
        storageKey: model.storageKey,
        baseVoice,
        checksumSha256: model.checksumSha256,
        displayName: model.displayName,
        description: model.description,
        version: model.version,
        language: primaryLang,
        supportedLanguages: model.supportedLanguages,
        status: "DEPLOYED",
      });

      const deployed = await prisma.$transaction(async (trx) => {
        const updatedModel = await trx.modelVersion.update({
          where: { id: model.id },
          data: { status: "DEPLOYED" },
        });

        const activatedVoice = await trx.voice.upsert({
          where: { slug: voiceSlug },
          update: {
            isActive: true,
            engine: "ENGINE_B",
          },
          create: {
            slug: voiceSlug,
            name: model.displayName,
            displayName: model.displayName,
            engine: "ENGINE_B",
            language: primaryLang,
            gender: inferGenderFromBaseVoice(baseVoice),
            style: "Fine-Tuned Studio",
            blendSpec: Prisma.JsonNull,
            license: "Vaani-Consent-Verified-1.0",
            isFeatured: true,
            isActive: true,
          },
        });

        await trx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "MODEL_DEPLOYED",
            targetType: "ModelVersion",
            targetId: model.id,
            metadata: {
              slug: model.slug,
              voiceSlug: activatedVoice.slug,
              storageKey: model.storageKey,
              checksumSha256: model.checksumSha256,
            },
            ipAddress: req.ip ?? null,
          },
        });

        return { updatedModel, activatedVoice };
      });

      res.json({
        model: toModelDto(deployed.updatedModel),
        voice: toVoiceDto(deployed.activatedVoice),
        registration,
      });
    }),
  );

  router.get(
    "/api/admin/audit-events",
    asyncHandler(async (req, res) => {
      const query = AuditQuerySchema.parse(req.query);
      const where: Prisma.AuditEventWhereInput = {};
      if (query.action) where.action = query.action;
      if (query.targetType) where.targetType = query.targetType;
      if (query.actorId) where.actorId = query.actorId;

      const [events, total] = await Promise.all([
        prisma.auditEvent.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: query.limit,
          skip: query.offset,
        }),
        prisma.auditEvent.count({ where }),
      ]);

      res.json({
        events: events.map(toAuditEventDto),
        total,
      });
    }),
  );

  return router;
}
