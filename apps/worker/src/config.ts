import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

export function ensureEnvLoaded(): void {
  if (process.env.DATABASE_URL && process.env.REDIS_URL && process.env.S3_ENDPOINT) {
    return;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.env"),
    path.resolve(here, "../../../../.env"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      loadDotenv({ path: candidate });
      return;
    }
  }
}

ensureEnvLoaded();

export interface WorkerConfig {
  nodeEnv: string;
  databaseUrl: string;
  redisUrl: string;
  inferenceUrl: string;
  internalApiKey: string;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3ForcePathStyle: boolean;
  kokoroModelPath: string;
  kokoroVoicesPath: string;
  trainingServiceDir: string;
  trainingPythonBin: string;
  audioConcurrency: number;
  trainingConcurrency: number;
  inferenceTimeoutMs: number;
  trainingTimeoutMs: number;
}

export function loadWorkerConfig(
  overrides: Partial<WorkerConfig> = {},
): WorkerConfig {
  ensureEnvLoaded();

  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "../../..");
  const defaultTrainingDir = path.join(repoRoot, "services", "training");
  const defaultVenvPython = path.join(
    defaultTrainingDir,
    ".venv",
    "bin",
    "python",
  );

  const resolvedPython =
    overrides.trainingPythonBin ??
    process.env.WORKER_TRAINING_PYTHON_BIN ??
    (existsSync(defaultVenvPython)
      ? defaultVenvPython
      : process.env.TRAINING_PYTHON_BIN ?? defaultVenvPython);

  return {
    nodeEnv: (overrides.nodeEnv ?? process.env.NODE_ENV ?? "development").trim(),
    databaseUrl:
      overrides.databaseUrl ??
      process.env.DATABASE_URL ??
      "postgresql://vaani:vaani_dev_pass@127.0.0.1:5440/vaani?schema=public",
    redisUrl: overrides.redisUrl ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6389",
    inferenceUrl: (
      overrides.inferenceUrl ??
      process.env.INFERENCE_URL ??
      "http://127.0.0.1:8100"
    ).replace(/\/+$/, ""),
    internalApiKey:
      overrides.internalApiKey ??
      process.env.INTERNAL_API_KEY ??
      "vaani-internal-dev-key",
    s3Endpoint:
      overrides.s3Endpoint ?? process.env.S3_ENDPOINT ?? "http://127.0.0.1:9100",
    s3Region: overrides.s3Region ?? process.env.S3_REGION ?? "us-east-1",
    s3Bucket: overrides.s3Bucket ?? process.env.S3_BUCKET ?? "vaani-storage",
    s3AccessKey:
      overrides.s3AccessKey ?? process.env.S3_ACCESS_KEY ?? "vaaniadmin",
    s3SecretKey:
      overrides.s3SecretKey ??
      process.env.S3_SECRET_KEY ??
      "vaaniadmin_dev_pass",
    s3ForcePathStyle:
      overrides.s3ForcePathStyle ??
      (process.env.S3_FORCE_PATH_STYLE ?? "true").trim().toLowerCase() !== "false",
    kokoroModelPath:
      overrides.kokoroModelPath ??
      process.env.KOKORO_MODEL_PATH ??
      "/Users/akshatshukla/.local/share/kokoro/kokoro-v1.0.onnx",
    kokoroVoicesPath:
      overrides.kokoroVoicesPath ??
      process.env.KOKORO_VOICES_PATH ??
      "/Users/akshatshukla/.local/share/kokoro/voices-v1.0.bin",
    trainingServiceDir:
      overrides.trainingServiceDir ??
      process.env.TRAINING_SERVICE_DIR ??
      defaultTrainingDir,
    trainingPythonBin: resolvedPython,
    audioConcurrency: Math.max(
      1,
      Number(
        overrides.audioConcurrency ??
          process.env.WORKER_AUDIO_CONCURRENCY ??
          2,
      ),
    ),
    trainingConcurrency: 1,
    inferenceTimeoutMs: overrides.inferenceTimeoutMs ?? 120_000,
    trainingTimeoutMs: overrides.trainingTimeoutMs ?? 600_000,
  };
}
