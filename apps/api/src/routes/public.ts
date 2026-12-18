import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { AudioFormatSchema } from "@vaani/contracts";
import type { PrismaClient } from "@vaani/database";
import type { ApiConfig } from "../config.js";
import { HttpError, asyncHandler } from "../errors.js";
import type { InferenceClient } from "../lib/inference.js";
import { toVoiceDto } from "../lib/mappers.js";
import type { SlidingWindowRateLimiter } from "../lib/rateLimit.js";
import { pipeAudioResponse, type ObjectStorageClient } from "../lib/s3.js";

export const PUBLIC_AUDITION_DEMO_VOICES = new Set<string>([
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

const PublicAuditionRequestSchema = z.object({
  text: z.string().trim().min(1).max(160),
  voiceId: z.string().trim().min(1).max(64).default("af_heart"),
  language: z.string().trim().min(2).max(16).optional(),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  format: AudioFormatSchema.default("mp3"),
});

interface AuditionRecord {
  storageKey: string;
  contentType: string;
  expiresAt: number;
}

const AUDITION_KEY_RE = /^aud_[a-f0-9]{32}$/;

export function createPublicRouter(deps: {
  prisma: PrismaClient;
  config: ApiConfig;
  inference: InferenceClient;
  storage: ObjectStorageClient;
  rateLimiter: SlidingWindowRateLimiter;
}): Router {
  const router = Router();
  const { prisma, config, inference, storage, rateLimiter } = deps;
  const auditionStore = new Map<string, AuditionRecord>();

  function sweepExpired(now = Date.now()): void {
    for (const [k, rec] of auditionStore.entries()) {
      if (rec.expiresAt <= now) {
        auditionStore.delete(k);
      }
    }
    while (auditionStore.size > 500) {
      const oldestKey = auditionStore.keys().next().value;
      if (!oldestKey) break;
      auditionStore.delete(oldestKey);
    }
  }

  router.get(
    "/api/public/voices",
    asyncHandler(async (_req, res) => {
      const voices = await prisma.voice.findMany({
        where: {
          slug: { in: Array.from(PUBLIC_AUDITION_DEMO_VOICES) },
          isActive: true,
        },
        orderBy: [{ engine: "asc" }, { isFeatured: "desc" }, { slug: "asc" }],
      });
      res.json({
        voices: voices.map(toVoiceDto),
        total: voices.length,
      });
    }),
  );

  router.post(
    "/api/public/audition",
    asyncHandler(async (req, res) => {
      const clientIp = req.ip || req.socket.remoteAddress || "unknown";
      const limit = rateLimiter.check(clientIp);
      res.setHeader("X-RateLimit-Limit", String(limit.limit));
      res.setHeader("X-RateLimit-Remaining", String(limit.remaining));

      if (!limit.allowed) {
        res.setHeader("Retry-After", String(limit.retryAfterSec));
        throw new HttpError(
          429,
          "AUDITION_RATE_LIMITED",
          `Rate limit exceeded. Try again in ${limit.retryAfterSec} seconds.`,
        );
      }

      const input = PublicAuditionRequestSchema.parse(req.body ?? {});
      if (!PUBLIC_AUDITION_DEMO_VOICES.has(input.voiceId)) {
        throw new HttpError(
          400,
          "AUDITION_VOICE_NOT_ALLOWLISTED",
          `Voice '${input.voiceId}' is not in the public audition allowlist`,
        );
      }

      const voice = await prisma.voice.findUnique({
        where: { slug: input.voiceId },
      });
      if (!voice || !voice.isActive) {
        throw new HttpError(
          404,
          "VOICE_NOT_AVAILABLE",
          `Voice '${input.voiceId}' is not currently active`,
        );
      }

      let modelSlug = "kokoro-82m-v1.0";
      if (voice.engine === "ENGINE_B") {
        const deployedB = await prisma.modelVersion.findFirst({
          where: {
            engineType: "ENGINE_B",
            status: "DEPLOYED",
            supportedLanguages: { has: voice.language },
          },
          orderBy: { updatedAt: "desc" },
        });
        if (!deployedB) {
          throw new HttpError(
            503,
            "ENGINE_B_UNAVAILABLE",
            "No deployed Engine B checkpoint is active for this demo voice",
          );
        }
        modelSlug = deployedB.slug;
      }

      const blendSpec = Array.isArray(voice.blendSpec)
        ? (voice.blendSpec as Array<{ voiceId: string; weight: number }>)
        : undefined;

      const synth = await inference.synthesize({
        text: input.text,
        voiceId: voice.slug,
        modelVersion: modelSlug,
        language: input.language ?? voice.language,
        speed: input.speed,
        format: input.format,
        blendSpec,
        outputPrefix: "public-auditions",
      });

      sweepExpired();
      const key = `aud_${crypto.randomBytes(16).toString("hex")}`;
      const expiresInSec = Math.max(60, Math.floor(config.auditionTtlMs / 1000));
      auditionStore.set(key, {
        storageKey: synth.storageKey,
        contentType: synth.contentType,
        expiresAt: Date.now() + config.auditionTtlMs,
      });

      res.status(201).json({
        key,
        audioUrl: `/api/public/audition/${key}`,
        contentType: synth.contentType,
        durationMs: synth.durationMs,
        waveformPeaks: synth.waveformPeaks,
        voiceId: voice.slug,
        modelVersion: synth.modelVersion ?? modelSlug,
        expiresInSec,
      });
    }),
  );

  router.get(
    "/api/public/audition/:key",
    asyncHandler(async (req, res) => {
      const key = String(req.params.key ?? "").trim();
      if (!AUDITION_KEY_RE.test(key)) {
        throw new HttpError(404, "AUDITION_NOT_FOUND", "Audition clip not found");
      }

      const record = auditionStore.get(key);
      if (!record || record.expiresAt <= Date.now()) {
        auditionStore.delete(key);
        throw new HttpError(
          404,
          "AUDITION_EXPIRED",
          "Audition clip not found or expired",
        );
      }

      const obj = await storage.getObjectRange(
        record.storageKey,
        req.header("range"),
        record.contentType,
      );
      const ext = record.contentType === "audio/wav" ? "wav" : "mp3";
      await pipeAudioResponse(res, obj, {
        filename: `${key}.${ext}`,
        cacheControl: "private, max-age=300",
      });
    }),
  );

  return router;
}
