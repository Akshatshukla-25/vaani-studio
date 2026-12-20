import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Job } from "bullmq";
import {
  TrainingPipelineOutputSchema,
  type TrainingPipelineOutput,
} from "@vaani/contracts";
import { Prisma, type PrismaClient } from "@vaani/database";
import type { WorkerConfig } from "../config.js";

export const TRAINING_RUN_QUEUE = "training-run";

export interface TrainingRunJobPayload {
  trainingRunId: string;
}

export type TrainingPipelineExecutor = (params: {
  configPath: string;
  runId: string;
  seed: number;
  outputJsonPath: string;
}) => Promise<TrainingPipelineOutput>;

async function loadExperimentPreset(
  trainingServiceDir: string,
  targetSlug: string,
  targetLanguage: string,
): Promise<Record<string, unknown> | null> {
  const configsDir = path.join(trainingServiceDir, "experiments", "configs");
  const candidates = [
    `${targetSlug}.json`,
    `${targetSlug.replace(/-/g, "_")}.json`,
    targetLanguage.toLowerCase().startsWith("hi")
      ? "vaani_hindi_warm_v1.json"
      : "vaani_acoustic_v1.json",
  ];

  for (const name of candidates) {
    const full = path.join(configsDir, name);
    if (existsSync(full)) {
      const raw = await fs.readFile(full, "utf8");
      return JSON.parse(raw) as Record<string, unknown>;
    }
  }
  return null;
}

export async function buildPipelineConfigJson(params: {
  trainingServiceDir: string;
  rawConfig: unknown;
  datasetName: string;
  datasetVersion: string;
  baseModel: string;
  seed: number;
}): Promise<{
  pipelineConfig: Record<string, unknown>;
  meta: {
    targetSlug: string;
    voiceSlug: string;
    displayName: string;
    baseModel: string;
    baseVoice: string;
    language: string;
    supportedLanguages: string[];
    version: string;
  };
}> {
  const cfg =
    params.rawConfig && typeof params.rawConfig === "object"
      ? (params.rawConfig as Record<string, unknown>)
      : {};

  // Native vaani_acoustic_v1.json shape already matches services/training directly
  if (
    typeof cfg.modelSlug === "string" &&
    typeof cfg.training === "object" &&
    cfg.training !== null &&
    typeof cfg.evaluation === "object" &&
    cfg.evaluation !== null
  ) {
    const targetSlug = String(cfg.modelSlug);
    const voiceSlug = String(cfg.voiceSlug ?? targetSlug.replace(/-/g, "_"));
    const language = String(cfg.language ?? "en-us");
    const supportedLanguages = Array.isArray(cfg.supportedLanguages)
      ? cfg.supportedLanguages.map((l) => String(l))
      : [language];

    return {
      pipelineConfig: {
        ...cfg,
        datasetName: params.datasetName,
        datasetVersion: params.datasetVersion,
      },
      meta: {
        targetSlug,
        voiceSlug,
        displayName: String(cfg.displayName ?? targetSlug),
        baseModel: String(cfg.baseModel ?? params.baseModel),
        baseVoice: String(cfg.baseVoice ?? "am_adam"),
        language,
        supportedLanguages,
        version: String(cfg.version ?? "1.0.0"),
      },
    };
  }

  // Translate @vaani/contracts TrainingRunConfig into services/training experiment schema
  const targetSlug = String(
    cfg.targetSlug ?? cfg.runName ?? "vaani-engine-b-custom",
  ).trim();
  const targetLanguage = String(cfg.targetLanguage ?? "en-us").trim();
  const preset = await loadExperimentPreset(
    params.trainingServiceDir,
    targetSlug,
    targetLanguage,
  );

  const isHindi = targetLanguage.toLowerCase().startsWith("hi");
  const baseVoice = String(
    cfg.baseVoice ?? preset?.baseVoice ?? (isHindi ? "hf_alpha" : "am_adam"),
  );
  const voiceSlug = String(cfg.voiceSlug ?? targetSlug.replace(/-/g, "_"));
  const displayName = String(cfg.displayName ?? targetSlug);
  const baseModel = String(cfg.baseModel ?? params.baseModel);
  const version = String(cfg.version ?? "1.0.0");
  const supportedLanguages = Array.isArray(cfg.supportedLanguages)
    ? cfg.supportedLanguages.map((l) => String(l))
    : targetLanguage === "en-us"
      ? ["en-us", "en-gb"]
      : [targetLanguage];

  const epochs =
    typeof cfg.epochs === "number" && Number.isFinite(cfg.epochs)
      ? Math.max(1, Math.trunc(cfg.epochs))
      : 40;
  const lr =
    typeof cfg.learningRate === "number" && Number.isFinite(cfg.learningRate)
      ? cfg.learningRate
      : 0.025;
  const styleReg =
    typeof cfg.styleRegularization === "number" &&
    Number.isFinite(cfg.styleRegularization)
      ? cfg.styleRegularization
      : 0.015;

  const rawPrompts = Array.isArray(cfg.samplePrompts) ? cfg.samplePrompts : [];
  const prompts =
    rawPrompts.length > 0
      ? rawPrompts.map((p, idx) => {
          const item = (p && typeof p === "object" ? p : {}) as Record<
            string,
            unknown
          >;
          return {
            promptId: String(item.id ?? `eval_${idx + 1}`),
            language: String(item.language ?? targetLanguage),
            text: String(
              item.text ??
                "Vaani Engine B evaluation prompt verifying acoustic alignment.",
            ),
          };
        })
      : ((preset?.evaluation as { prompts?: unknown[] } | undefined)?.prompts ?? [
          {
            promptId: "eval_01",
            language: targetLanguage,
            text: isHindi
              ? "संतुलित और आत्मीय स्वर हर कथा को गहराई प्रदान करता है।"
              : "Precision storytelling balances natural cadence with warm vocal depth.",
          },
        ]);

  const targetSpeakerFilter = String(
    cfg.targetSpeakerFilter ??
      preset?.targetSpeakerFilter ??
      (isHindi ? "vaani_hindi_warm_v1" : "vaani_editorial_v1"),
  );

  return {
    pipelineConfig: {
      modelSlug: targetSlug,
      voiceSlug,
      version,
      displayName,
      description: `Fine-tuned Engine B model '${displayName}' (${targetLanguage})`,
      baseModel,
      baseVoice,
      language: targetLanguage,
      supportedLanguages,
      datasetName: params.datasetName,
      datasetVersion: params.datasetVersion,
      targetSpeakerFilter,
      training: {
        epochs,
        styleLr: lr,
        eqLr: Math.min(0.25, Math.max(0.02, lr * 2.5)),
        prosodyLr: Math.min(0.1, Math.max(0.005, lr * 0.6)),
        styleRegWeight: styleReg,
        eqSmoothnessWeight: 0.025,
        defaultSeed: params.seed,
        targetLufs: -18.0,
        trainRatio: 0.66,
        valRatio: 0.17,
        testRatio: 0.17,
      },
      evaluation: {
        prompts,
      },
    },
    meta: {
      targetSlug,
      voiceSlug,
      displayName,
      baseModel,
      baseVoice,
      language: targetLanguage,
      supportedLanguages,
      version,
    },
  };
}

export function createSubprocessTrainingExecutor(
  config: WorkerConfig,
): TrainingPipelineExecutor {
  return async ({ configPath, runId, seed, outputJsonPath }) => {
    const args = [
      "-m",
      "vaani_training.run_pipeline",
      "--config",
      configPath,
      "--run-id",
      runId,
      "--seed",
      String(seed),
      "--output-json",
      outputJsonPath,
    ];

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONPATH: process.env.PYTHONPATH
        ? `${config.trainingServiceDir}${path.delimiter}${process.env.PYTHONPATH}`
        : config.trainingServiceDir,
      S3_ENDPOINT: config.s3Endpoint,
      S3_BUCKET: config.s3Bucket,
      S3_ACCESS_KEY: config.s3AccessKey,
      S3_SECRET_KEY: config.s3SecretKey,
      S3_REGION: config.s3Region,
      S3_FORCE_PATH_STYLE: String(config.s3ForcePathStyle),
      KOKORO_MODEL_PATH: config.kokoroModelPath,
      KOKORO_VOICES_PATH: config.kokoroVoicesPath,
    };

    await new Promise<void>((resolve, reject) => {
      const child = spawn(config.trainingPythonBin, args, {
        cwd: config.trainingServiceDir,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(
          new Error(
            `Training pipeline timed out after ${config.trainingTimeoutMs}ms`,
          ),
        );
      }, config.trainingTimeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        if (stdout.length < 32_768) stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderr.length < 32_768) stderr += chunk.toString("utf8");
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            new Error(
              `Training pipeline exited with code ${code}: ${stderr.slice(-1500) || stdout.slice(-1500)}`,
            ),
          );
          return;
        }
        resolve();
      });
    });

    const rawJson = await fs.readFile(outputJsonPath, "utf8");
    return TrainingPipelineOutputSchema.parse(JSON.parse(rawJson));
  };
}

export function createTrainingRunProcessor(deps: {
  prisma: PrismaClient;
  config: WorkerConfig;
  runPipeline?: TrainingPipelineExecutor;
}) {
  const { prisma, config } = deps;
  const runPipeline =
    deps.runPipeline ?? createSubprocessTrainingExecutor(config);

  return async function processTrainingRun(
    job: Pick<Job<TrainingRunJobPayload>, "data">,
  ): Promise<{ status: string; targetSlug?: string }> {
    const { trainingRunId } = job.data;

    const run = await prisma.trainingRun.findUnique({
      where: { id: trainingRunId },
      include: { dataset: true },
    });
    if (!run) {
      return { status: "MISSING" };
    }

    await prisma.trainingRun.update({
      where: { id: run.id },
      data: { status: "RUNNING" },
    });

    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), `vaani-train-${run.id}-`),
    );
    const tmpConfigPath = path.join(tmpDir, "config.json");
    const tmpOutputPath = path.join(tmpDir, "output.json");

    try {
      const { pipelineConfig, meta } = await buildPipelineConfigJson({
        trainingServiceDir: config.trainingServiceDir,
        rawConfig: run.config,
        datasetName: run.dataset.name,
        datasetVersion: run.dataset.version,
        baseModel: run.baseModel,
        seed: run.seed,
      });

      await fs.writeFile(
        tmpConfigPath,
        JSON.stringify(pipelineConfig, null, 2),
        "utf8",
      );

      const summary = await runPipeline({
        configPath: tmpConfigPath,
        runId: run.id,
        seed: run.seed,
        outputJsonPath: tmpOutputPath,
      });

      await prisma.$transaction(async (trx) => {
        await trx.trainingRun.update({
          where: { id: run.id },
          data: {
            status: "COMPLETED",
            metrics: summary.metrics as unknown as Prisma.InputJsonValue,
            sampleAudioKeys:
              summary.sampleAudioKeys as unknown as Prisma.InputJsonValue,
            outputStorageKey: summary.outputStorageKey,
            checksumSha256: summary.checksumSha256,
            approvalStatus: "PENDING",
            completedAt: new Date(),
          },
        });

        const existingModel = await trx.modelVersion.findUnique({
          where: { slug: summary.targetSlug },
        });

        if (!existingModel) {
          await trx.modelVersion.create({
            data: {
              slug: summary.targetSlug,
              engineType: "ENGINE_B",
              baseModel: meta.baseModel,
              version: meta.version,
              displayName: meta.displayName,
              description: `Candidate Engine B checkpoint trained by run ${run.id}`,
              supportedLanguages: meta.supportedLanguages,
              status: "EVALUATING",
              storageKey: summary.outputStorageKey,
              checksumSha256: summary.checksumSha256,
              metrics: summary.metrics as unknown as Prisma.InputJsonValue,
              trainingRunId: run.id,
            },
          });
        } else if (existingModel.status !== "DEPLOYED") {
          await trx.modelVersion.update({
            where: { id: existingModel.id },
            data: {
              engineType: "ENGINE_B",
              baseModel: meta.baseModel,
              version: meta.version,
              displayName: meta.displayName,
              supportedLanguages: meta.supportedLanguages,
              status: "EVALUATING",
              storageKey: summary.outputStorageKey,
              checksumSha256: summary.checksumSha256,
              metrics: summary.metrics as unknown as Prisma.InputJsonValue,
              trainingRunId: run.id,
            },
          });
        }

        await trx.auditEvent.create({
          data: {
            actorId: run.createdById,
            action: "TRAINING_RUN_COMPLETED",
            targetType: "TrainingRun",
            targetId: run.id,
            metadata: {
              targetSlug: summary.targetSlug,
              outputStorageKey: summary.outputStorageKey,
              checksumSha256: summary.checksumSha256,
              approvalStatus: "PENDING",
            },
          },
        });
      });

      return { status: "COMPLETED", targetSlug: summary.targetSlug };
    } catch (err) {
      const errMessage =
        err instanceof Error ? err.message : "Training pipeline failed";

      await prisma.$transaction(async (trx) => {
        await trx.trainingRun.update({
          where: { id: run.id },
          data: {
            status: "FAILED",
            metrics: { error: errMessage.slice(0, 2000) },
          },
        });

        await trx.auditEvent.create({
          data: {
            actorId: run.createdById,
            action: "TRAINING_RUN_FAILED",
            targetType: "TrainingRun",
            targetId: run.id,
            metadata: { error: errMessage.slice(0, 1000) },
          },
        });
      });

      throw err;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };
}
