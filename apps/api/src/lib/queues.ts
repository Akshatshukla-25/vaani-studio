import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { VoiceBlendComponent } from "@vaani/contracts";
import type { ApiConfig } from "../config.js";

export const AUDIO_GENERATION_QUEUE = "audio-generation";
export const TRAINING_RUN_QUEUE = "training-run";

export interface AudioGenerationJobPayload {
  generationId: string;
  blendSpec?: VoiceBlendComponent[];
}

export interface TrainingRunJobPayload {
  trainingRunId: string;
}

export interface QueueManager {
  enqueueAudioGeneration(payload: AudioGenerationJobPayload): Promise<string>;
  removeAudioGeneration(generationId: string): Promise<void>;
  enqueueTrainingRun(payload: TrainingRunJobPayload): Promise<string>;
  checkHealth(): Promise<boolean>;
  close(): Promise<void>;
}

export function parseRedisConnectionOptions(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const dbStr = parsed.pathname.replace(/^\//, "");
  const db = dbStr ? Number.parseInt(dbStr, 10) : 0;
  return {
    host: parsed.hostname || "127.0.0.1",
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isNaN(db) ? 0 : db,
    tls: parsed.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null as null,
    enableReadyCheck: false,
  };
}

export class BullMqManager implements QueueManager {
  private readonly redis: Redis;
  private readonly audioQueue: Queue<AudioGenerationJobPayload>;
  private readonly trainingQueue: Queue<TrainingRunJobPayload>;

  constructor(config: ApiConfig) {
    const connection = parseRedisConnectionOptions(config.redisUrl);
    this.redis = new Redis(connection);

    this.audioQueue = new Queue<AudioGenerationJobPayload>(
      AUDIO_GENERATION_QUEUE,
      {
        connection,
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 1500 },
          removeOnComplete: 200,
          removeOnFail: 500,
        },
      },
    );

    this.trainingQueue = new Queue<TrainingRunJobPayload>(TRAINING_RUN_QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
  }

  async enqueueAudioGeneration(
    payload: AudioGenerationJobPayload,
  ): Promise<string> {
    const job = await this.audioQueue.add("synthesize", payload, {
      jobId: payload.generationId,
    });
    return String(job.id ?? payload.generationId);
  }

  async removeAudioGeneration(generationId: string): Promise<void> {
    const job = await this.audioQueue.getJob(generationId);
    if (job) {
      await job.remove().catch(() => undefined);
    }
  }

  async enqueueTrainingRun(payload: TrainingRunJobPayload): Promise<string> {
    const job = await this.trainingQueue.add("train-engine-b", payload, {
      jobId: payload.trainingRunId,
    });
    return String(job.id ?? payload.trainingRunId);
  }

  async checkHealth(): Promise<boolean> {
    try {
      const pong = await this.redis.ping();
      return pong === "PONG";
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.audioQueue.close(),
      this.trainingQueue.close(),
      this.redis.quit(),
    ]);
  }
}
