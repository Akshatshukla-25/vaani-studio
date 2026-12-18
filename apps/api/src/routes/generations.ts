import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  CreateGenerationRequestSchema,
  ListGenerationsQuerySchema,
  VoiceBlendSpecSchema,
} from "@vaani/contracts";
import { Prisma, type PrismaClient } from "@vaani/database";
import { HttpError, asyncHandler } from "../errors.js";
import { toGenerationDto } from "../lib/mappers.js";
import type { QueueManager } from "../lib/queues.js";
import { pipeAudioResponse, type ObjectStorageClient } from "../lib/s3.js";
import { getUserUsageBalance } from "../lib/usage.js";

const ExtendedListGenerationsQuerySchema = ListGenerationsQuerySchema.extend({
  modelVersionId: z.string().min(1).optional(),
  q: z.string().max(200).optional(),
});

export function createGenerationsRouter(deps: {
  prisma: PrismaClient;
  queues: QueueManager;
  storage: ObjectStorageClient;
}): Router {
  const router = Router();
  const { prisma, queues, storage } = deps;

  router.post(
    "/api/generations",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const headerKey = req.header("idempotency-key")?.trim();
      const rawBody =
        req.body && typeof req.body === "object"
          ? { ...(req.body as Record<string, unknown>) }
          : {};

      if (!rawBody.idempotencyKey && headerKey) {
        rawBody.idempotencyKey = headerKey;
      }

      const input = CreateGenerationRequestSchema.parse(rawBody);
      const clientProvidedIdempotency = Boolean(input.idempotencyKey);
      const idempotencyKey =
        input.idempotencyKey?.trim() || `gen-${crypto.randomUUID()}`;

      // Resolve voice & modelVersion (accept either DB id or canonical slug)
      const [voice, modelVersion] = await Promise.all([
        prisma.voice.findFirst({
          where: { OR: [{ id: input.voiceId }, { slug: input.voiceId }] },
        }),
        prisma.modelVersion.findFirst({
          where: {
            OR: [
              { id: input.modelVersionId },
              { slug: input.modelVersionId },
            ],
          },
        }),
      ]);

      if (!voice || !voice.isActive) {
        throw new HttpError(
          400,
          "VOICE_NOT_ALLOWLISTED",
          `Voice '${input.voiceId}' does not exist or is not active`,
        );
      }

      if (!modelVersion || modelVersion.status !== "DEPLOYED") {
        throw new HttpError(
          400,
          "MODEL_NOT_DEPLOYED",
          `Model '${input.modelVersionId}' does not exist or is not DEPLOYED`,
        );
      }

      if (
        voice.engine === "ENGINE_B" &&
        modelVersion.engineType !== "ENGINE_B"
      ) {
        throw new HttpError(
          400,
          "ENGINE_MISMATCH",
          `Engine B voice '${voice.slug}' requires a deployed Engine B model`,
        );
      }

      if (input.blendSpec) {
        VoiceBlendSpecSchema.parse(input.blendSpec);
        const componentIds = input.blendSpec.map((c) => c.voiceId);
        const baseVoices = await prisma.voice.findMany({
          where: {
            slug: { in: componentIds },
            engine: "ENGINE_A",
            isActive: true,
          },
        });
        const validSet = new Set(
          baseVoices.filter((v) => v.blendSpec === null).map((v) => v.slug),
        );
        const invalid = componentIds.filter((id) => !validSet.has(id));
        if (invalid.length > 0) {
          throw new HttpError(
            400,
            "INVALID_BLEND_SPEC",
            `Blend components must reference active Engine A base voices. Invalid: ${invalid.join(", ")}`,
          );
        }
      }

      if (input.projectId) {
        const project = await prisma.project.findFirst({
          where: { id: input.projectId, ownerId: auth.user.id },
        });
        if (!project) {
          throw new HttpError(404, "PROJECT_NOT_FOUND", "Project not found");
        }
      }

      const charCost = input.text.length;

      let result: { generation: Awaited<ReturnType<typeof prisma.generation.findUniqueOrThrow>>; created: boolean };
      try {
        result = await prisma.$transaction(async (trx) => {
          // Row-level lock serializes quota checks for concurrent requests by the same user
          await trx.$executeRaw`SELECT id FROM "User" WHERE id = ${auth.user.id} FOR UPDATE`;

          if (clientProvidedIdempotency) {
            const existing = await trx.generation.findUnique({
              where: { idempotencyKey },
            });
            if (existing) {
              if (existing.userId !== auth.user.id) {
                throw new HttpError(
                  409,
                  "IDEMPOTENCY_KEY_CONFLICT",
                  "Idempotency key belongs to another user",
                );
              }
              if (
                existing.text !== input.text ||
                existing.voiceId !== voice.id ||
                existing.modelVersionId !== modelVersion.id ||
                existing.format !== input.format
              ) {
                throw new HttpError(
                  409,
                  "IDEMPOTENCY_PAYLOAD_MISMATCH",
                  "Idempotency key was already used with different generation parameters",
                );
              }
              return { generation: existing, created: false };
            }
          }

          const balance = await getUserUsageBalance(trx, auth.user.id);
          if (balance.remainingChars < charCost) {
            throw new HttpError(
              402,
              "QUOTA_EXCEEDED",
              `Insufficient character quota: ${balance.remainingChars} remaining, ${charCost} required`,
              {
                remainingChars: balance.remainingChars,
                requiredChars: charCost,
                monthlyCharQuota: balance.monthlyCharQuota,
              },
            );
          }

          const created = await trx.generation.create({
            data: {
              userId: auth.user.id,
              projectId: input.projectId ?? null,
              voiceId: voice.id,
              modelVersionId: modelVersion.id,
              text: input.text,
              language: input.language,
              speed: input.speed,
              format: input.format,
              status: "QUEUED",
              idempotencyKey,
            },
          });

          await trx.usageLedger.create({
            data: {
              userId: auth.user.id,
              generationId: created.id,
              kind: "RESERVE",
              characters: charCost,
              computeMs: 0,
              costMicrocents: 0,
              note: `Reserved ${charCost} chars for ${modelVersion.slug}`,
            },
          });

          return { generation: created, created: true };
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        ) {
          const existing = await prisma.generation.findUnique({
            where: { idempotencyKey },
          });
          if (existing && existing.userId === auth.user.id) {
            res.status(200).json(toGenerationDto(existing));
            return;
          }
          throw new HttpError(
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
            "Idempotency key conflict",
          );
        }
        throw err;
      }

      if (!result.created) {
        res.status(200).json(toGenerationDto(result.generation));
        return;
      }

      try {
        await queues.enqueueAudioGeneration({
          generationId: result.generation.id,
          ...(input.blendSpec ? { blendSpec: input.blendSpec } : {}),
        });
      } catch (queueErr) {
        // Compensate DB state so failed queue dispatch never orphans reserved quota
        await prisma.$transaction(async (trx) => {
          await trx.generation.updateMany({
            where: { id: result.generation.id, status: "QUEUED" },
            data: {
              status: "FAILED",
              errorMessage: "Failed to enqueue audio synthesis job",
            },
          });
          const existingRefund = await trx.usageLedger.findFirst({
            where: { generationId: result.generation.id, kind: "REFUND" },
          });
          if (!existingRefund) {
            await trx.usageLedger.create({
              data: {
                userId: auth.user.id,
                generationId: result.generation.id,
                kind: "REFUND",
                characters: charCost,
                note: "Automatic refund after queue dispatch failure",
              },
            });
          }
        });
        throw new HttpError(
          503,
          "QUEUE_UNAVAILABLE",
          "Failed to enqueue synthesis job",
          queueErr instanceof Error ? queueErr.message : undefined,
        );
      }

      res.status(201).json(toGenerationDto(result.generation));
    }),
  );

  router.get(
    "/api/generations",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const query = ExtendedListGenerationsQuerySchema.parse(req.query);

      const where: Prisma.GenerationWhereInput = {
        userId: auth.user.id,
      };
      if (query.projectId) {
        where.projectId = query.projectId;
      }
      if (query.status) {
        where.status = query.status;
      }
      if (query.modelVersionId) {
        where.modelVersionId = query.modelVersionId;
      }
      if (query.q && query.q.trim()) {
        where.text = { contains: query.q.trim(), mode: "insensitive" };
      }

      const [generations, total] = await Promise.all([
        prisma.generation.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: query.limit,
          skip: query.offset,
        }),
        prisma.generation.count({ where }),
      ]);

      res.json({
        generations: generations.map(toGenerationDto),
        total,
      });
    }),
  );

  router.get(
    "/api/generations/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");
      const generation = await prisma.generation.findFirst({
        where: { id, userId: auth.user.id },
      });
      if (!generation) {
        throw new HttpError(404, "GENERATION_NOT_FOUND", "Generation not found");
      }
      res.json(toGenerationDto(generation));
    }),
  );

  router.post(
    "/api/generations/:id/cancel",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");

      const updated = await prisma.$transaction(async (trx) => {
        await trx.$executeRaw`SELECT id FROM "User" WHERE id = ${auth.user.id} FOR UPDATE`;

        const existing = await trx.generation.findFirst({
          where: { id, userId: auth.user.id },
        });
        if (!existing) {
          throw new HttpError(
            404,
            "GENERATION_NOT_FOUND",
            "Generation not found",
          );
        }
        if (existing.status !== "QUEUED" && existing.status !== "PROCESSING") {
          throw new HttpError(
            409,
            "INVALID_STATE_TRANSITION",
            `Cannot cancel generation in status '${existing.status}'`,
          );
        }

        const cancelled = await trx.generation.update({
          where: { id: existing.id },
          data: {
            status: "CANCELLED",
            errorMessage: "Cancelled by user",
          },
        });

        const alreadyFinalized = await trx.usageLedger.findFirst({
          where: {
            generationId: existing.id,
            kind: { in: ["SETTLE", "REFUND"] },
          },
        });
        if (!alreadyFinalized) {
          await trx.usageLedger.create({
            data: {
              userId: auth.user.id,
              generationId: existing.id,
              kind: "REFUND",
              characters: existing.text.length,
              note: "Refunded on user cancellation",
            },
          });
        }

        return cancelled;
      });

      await queues.removeAudioGeneration(updated.id);
      res.json(toGenerationDto(updated));
    }),
  );

  router.delete(
    "/api/generations/:id",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");

      const deletedRecord = await prisma.$transaction(async (trx) => {
        await trx.$executeRaw`SELECT id FROM "User" WHERE id = ${auth.user.id} FOR UPDATE`;

        const existing = await trx.generation.findFirst({
          where: { id, userId: auth.user.id },
        });
        if (!existing) {
          throw new HttpError(
            404,
            "GENERATION_NOT_FOUND",
            "Generation not found",
          );
        }

        if (existing.status === "QUEUED" || existing.status === "PROCESSING") {
          const alreadyFinalized = await trx.usageLedger.findFirst({
            where: {
              generationId: existing.id,
              kind: { in: ["SETTLE", "REFUND"] },
            },
          });
          if (!alreadyFinalized) {
            await trx.usageLedger.create({
              data: {
                userId: auth.user.id,
                generationId: existing.id,
                kind: "REFUND",
                characters: existing.text.length,
                note: "Refunded on generation deletion",
              },
            });
          }
        }

        await trx.generation.delete({ where: { id: existing.id } });
        return existing;
      });

      await queues.removeAudioGeneration(deletedRecord.id);
      if (deletedRecord.storageKey) {
        await storage.deleteObject(deletedRecord.storageKey);
      }

      res.json({ deleted: true, id: deletedRecord.id });
    }),
  );

  router.get(
    "/api/generations/:id/audio",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const id = String(req.params.id ?? "");

      const generation = await prisma.generation.findFirst({
        where: { id, userId: auth.user.id },
      });
      if (!generation) {
        throw new HttpError(404, "GENERATION_NOT_FOUND", "Generation not found");
      }
      if (generation.status !== "COMPLETED" || !generation.storageKey) {
        throw new HttpError(
          409,
          "AUDIO_NOT_READY",
          `Audio is not ready (status: ${generation.status})`,
        );
      }

      const obj = await storage.getObjectRange(
        generation.storageKey,
        req.header("range"),
        generation.contentType,
      );
      const ext = generation.format === "wav" ? "wav" : "mp3";
      const download =
        String(req.query.download ?? "").toLowerCase() === "1" ||
        String(req.query.download ?? "").toLowerCase() === "true";

      await pipeAudioResponse(res, obj, {
        filename: `vaani-${generation.id}.${ext}`,
        download,
        cacheControl: "private, max-age=300",
      });
    }),
  );

  return router;
}
