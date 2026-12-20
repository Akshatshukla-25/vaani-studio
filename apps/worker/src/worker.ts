import { Worker } from "bullmq";
import { prisma as defaultPrisma, type PrismaClient } from "@vaani/database";
import { loadWorkerConfig, type WorkerConfig } from "./config.js";
import { parseRedisConnectionOptions } from "./lib/redis.js";
import {
  AUDIO_GENERATION_QUEUE,
  createAudioGenerationProcessor,
  type AudioGenerationJobPayload,
  type SynthesizeExecutor,
} from "./processors/audioGeneration.js";
import {
  TRAINING_RUN_QUEUE,
  createTrainingRunProcessor,
  type TrainingPipelineExecutor,
  type TrainingRunJobPayload,
} from "./processors/trainingRun.js";

export interface WorkerRuntimeOptions {
  config?: WorkerConfig;
  prisma?: PrismaClient;
  synthesize?: SynthesizeExecutor;
  runPipeline?: TrainingPipelineExecutor;
}

export interface WorkerRuntime {
  config: WorkerConfig;
  audioWorker: Worker<AudioGenerationJobPayload>;
  trainingWorker: Worker<TrainingRunJobPayload>;
  close(): Promise<void>;
}

export function startWorkers(options: WorkerRuntimeOptions = {}): WorkerRuntime {
  const config = options.config ?? loadWorkerConfig();
  const prisma = options.prisma ?? defaultPrisma;
  const connection = parseRedisConnectionOptions(config.redisUrl);

  const audioWorker = new Worker<AudioGenerationJobPayload>(
    AUDIO_GENERATION_QUEUE,
    createAudioGenerationProcessor({
      prisma,
      config,
      synthesize: options.synthesize,
    }),
    {
      connection,
      concurrency: config.audioConcurrency,
    },
  );

  const trainingWorker = new Worker<TrainingRunJobPayload>(
    TRAINING_RUN_QUEUE,
    createTrainingRunProcessor({
      prisma,
      config,
      runPipeline: options.runPipeline,
    }),
    {
      connection,
      concurrency: config.trainingConcurrency,
    },
  );

  audioWorker.on("failed", (job, err) => {
    console.error(
      `[vaani:worker] audio-generation job=${job?.id ?? "unknown"} failed:`,
      err.message,
    );
  });

  trainingWorker.on("failed", (job, err) => {
    console.error(
      `[vaani:worker] training-run job=${job?.id ?? "unknown"} failed:`,
      err.message,
    );
  });

  return {
    config,
    audioWorker,
    trainingWorker,
    async close() {
      await Promise.allSettled([
        audioWorker.close(),
        trainingWorker.close(),
      ]);
    },
  };
}
