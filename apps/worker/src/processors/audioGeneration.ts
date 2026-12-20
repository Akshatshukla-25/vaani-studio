import { UnrecoverableError, type Job } from "bullmq";
import {
  INTERNAL_API_KEY_HEADER,
  normalizeInferenceSynthesizeResponse,
  type SynthesisResult,
  type VoiceBlendComponent,
} from "@vaani/contracts";
import { Prisma, type PrismaClient } from "@vaani/database";
import type { WorkerConfig } from "../config.js";

export const AUDIO_GENERATION_QUEUE = "audio-generation";

export interface AudioGenerationJobPayload {
  generationId: string;
  blendSpec?: VoiceBlendComponent[];
}

export interface InferenceSynthesizeCall {
  text: string;
  voiceId: string;
  modelVersion: string;
  language: string;
  speed: number;
  format: "mp3" | "wav";
  blendSpec?: VoiceBlendComponent[];
  generationId: string;
  outputPrefix: string;
}

export type SynthesizeExecutor = (
  payload: InferenceSynthesizeCall,
) => Promise<SynthesisResult>;

export class DeterministicSynthesisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeterministicSynthesisError";
  }
}

export function createHttpSynthesizeExecutor(
  config: WorkerConfig,
): SynthesizeExecutor {
  return async (payload: InferenceSynthesizeCall): Promise<SynthesisResult> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (config.internalApiKey) {
      headers[INTERNAL_API_KEY_HEADER] = config.internalApiKey;
    }

    const res = await fetch(`${config.inferenceUrl}/internal/synthesize`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(config.inferenceTimeoutMs),
      body: JSON.stringify({
        text: payload.text,
        voice_id: payload.voiceId,
        model_version: payload.modelVersion,
        language: payload.language,
        speed: payload.speed,
        format: payload.format,
        blend_spec: payload.blendSpec,
        generation_id: payload.generationId,
        output_prefix: payload.outputPrefix,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      let detail = errText;
      try {
        const parsed = JSON.parse(errText) as { detail?: string };
        if (parsed.detail) detail = parsed.detail;
      } catch {
        // plain text fallback
      }
      const msg = `Inference error (${res.status}): ${detail || res.statusText}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new DeterministicSynthesisError(msg);
      }
      throw new Error(msg);
    }

    const json = await res.json();
    return normalizeInferenceSynthesizeResponse(json);
  };
}

export function createAudioGenerationProcessor(deps: {
  prisma: PrismaClient;
  config: WorkerConfig;
  synthesize?: SynthesizeExecutor;
}) {
  const { prisma, config } = deps;
  const synthesize = deps.synthesize ?? createHttpSynthesizeExecutor(config);

  return async function processAudioGeneration(
    job: Pick<Job<AudioGenerationJobPayload>, "data" | "attemptsMade" | "opts">,
  ): Promise<{ status: string; storageKey?: string }> {
    const { generationId, blendSpec } = job.data;

    const generation = await prisma.generation.findUnique({
      where: { id: generationId },
      include: {
        voice: true,
        modelVersion: true,
      },
    });

    if (!generation) {
      return { status: "MISSING" };
    }
    if (generation.status === "CANCELLED") {
      return { status: "CANCELLED" };
    }
    if (generation.status === "COMPLETED" && generation.storageKey) {
      return { status: "COMPLETED", storageKey: generation.storageKey };
    }

    const claimed = await prisma.generation.updateMany({
      where: {
        id: generation.id,
        status: { in: ["QUEUED", "PROCESSING"] },
      },
      data: {
        status: "PROCESSING",
        errorMessage: null,
      },
    });

    if (claimed.count === 0) {
      return { status: "SKIPPED" };
    }

    const resolvedBlendSpec =
      blendSpec ??
      (Array.isArray(generation.voice.blendSpec)
        ? (generation.voice.blendSpec as unknown as VoiceBlendComponent[])
        : undefined);

    try {
      const result = await synthesize({
        text: generation.text,
        voiceId: generation.voice.slug,
        modelVersion: generation.modelVersion.slug,
        language: generation.language,
        speed: generation.speed,
        format: generation.format === "wav" ? "wav" : "mp3",
        blendSpec: resolvedBlendSpec,
        generationId: generation.id,
        outputPrefix: "generations",
      });

      const outcome = await prisma.$transaction(async (trx) => {
        const fresh = await trx.generation.findUnique({
          where: { id: generation.id },
        });
        if (!fresh || fresh.status === "CANCELLED") {
          return { status: "CANCELLED" as const };
        }

        await trx.generation.update({
          where: { id: generation.id },
          data: {
            status: "COMPLETED",
            storageKey: result.storageKey,
            contentType: result.contentType,
            durationMs: result.durationMs,
            waveformPeaks: result.waveformPeaks as Prisma.InputJsonValue,
            errorMessage: null,
            completedAt: new Date(),
          },
        });

        const existingSettlement = await trx.usageLedger.findFirst({
          where: {
            generationId: generation.id,
            kind: { in: ["SETTLE", "REFUND"] },
          },
        });

        if (!existingSettlement) {
          await trx.usageLedger.create({
            data: {
              userId: generation.userId,
              generationId: generation.id,
              kind: "SETTLE",
              characters: generation.text.length,
              computeMs: result.processingMs ?? 0,
              costMicrocents: generation.text.length * 15,
              note: `Settled ${generation.modelVersion.slug} (${result.durationMs}ms)`,
            },
          });
        }

        return {
          status: "COMPLETED" as const,
          storageKey: result.storageKey,
        };
      });

      return outcome;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown synthesis failure";
      const isDeterministic = err instanceof DeterministicSynthesisError;
      const maxAttempts = job.opts?.attempts ?? 1;
      const willRetry = !isDeterministic && job.attemptsMade + 1 < maxAttempts;

      if (!willRetry) {
        await prisma.$transaction(async (trx) => {
          await trx.generation.updateMany({
            where: {
              id: generation.id,
              status: { in: ["QUEUED", "PROCESSING"] },
            },
            data: {
              status: "FAILED",
              errorMessage: message.slice(0, 1000),
            },
          });

          const existingSettlement = await trx.usageLedger.findFirst({
            where: {
              generationId: generation.id,
              kind: { in: ["SETTLE", "REFUND"] },
            },
          });

          if (!existingSettlement) {
            await trx.usageLedger.create({
              data: {
                userId: generation.userId,
                generationId: generation.id,
                kind: "REFUND",
                characters: generation.text.length,
                computeMs: 0,
                costMicrocents: 0,
                note: `Refunded after synthesis failure: ${message.slice(0, 180)}`,
              },
            });
          }
        });
      }

      if (isDeterministic) {
        throw new UnrecoverableError(message);
      }
      throw err;
    }
  };
}
