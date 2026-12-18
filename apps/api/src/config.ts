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

export interface ApiConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  apiUrl: string;
  webUrl: string;
  corsOrigins: string[];
  databaseUrl: string;
  redisUrl: string;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3ForcePathStyle: boolean;
  inferenceUrl: string;
  internalApiKey: string;
  sessionSecret: string;
  sessionTtlMs: number;
  devAuthBypass: boolean;
  oauthRedirectBaseUrl: string;
  googleClientId: string;
  googleClientSecret: string;
  githubClientId: string;
  githubClientSecret: string;
  auditionRateLimitMax: number;
  auditionRateLimitWindowMs: number;
  auditionTtlMs: number;
  trustProxy: boolean;
}

export function loadConfig(overrides: Partial<ApiConfig> = {}): ApiConfig {
  ensureEnvLoaded();

  const nodeEnv = (overrides.nodeEnv ?? process.env.NODE_ENV ?? "development").trim();
  const isProduction = nodeEnv === "production";

  const rawCors =
    process.env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173";
  const corsOrigins = rawCors
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  const rawSessionSecret =
    overrides.sessionSecret ??
    process.env.SESSION_SECRET ??
    "vaani-dev-session-secret-local-sandbox-32chars";

  if (isProduction && rawSessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters in production");
  }

  const devBypassFlag =
    (process.env.DEV_AUTH_BYPASS ?? "false").trim().toLowerCase() === "true";

  return {
    nodeEnv,
    isProduction,
    port: Number(overrides.port ?? process.env.API_PORT ?? process.env.PORT ?? 4100),
    apiUrl: overrides.apiUrl ?? process.env.API_URL ?? "http://127.0.0.1:4100",
    webUrl: overrides.webUrl ?? process.env.WEB_URL ?? "http://localhost:5173",
    corsOrigins: overrides.corsOrigins ?? corsOrigins,
    databaseUrl:
      overrides.databaseUrl ??
      process.env.DATABASE_URL ??
      "postgresql://vaani:vaani_dev_pass@127.0.0.1:5440/vaani?schema=public",
    redisUrl: overrides.redisUrl ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6389",
    s3Endpoint: overrides.s3Endpoint ?? process.env.S3_ENDPOINT ?? "http://127.0.0.1:9100",
    s3Region: overrides.s3Region ?? process.env.S3_REGION ?? "us-east-1",
    s3Bucket: overrides.s3Bucket ?? process.env.S3_BUCKET ?? "vaani-storage",
    s3AccessKey: overrides.s3AccessKey ?? process.env.S3_ACCESS_KEY ?? "vaaniadmin",
    s3SecretKey:
      overrides.s3SecretKey ?? process.env.S3_SECRET_KEY ?? "vaaniadmin_dev_pass",
    s3ForcePathStyle:
      overrides.s3ForcePathStyle ??
      (process.env.S3_FORCE_PATH_STYLE ?? "true").trim().toLowerCase() !== "false",
    inferenceUrl: (
      overrides.inferenceUrl ??
      process.env.INFERENCE_URL ??
      "http://127.0.0.1:8100"
    ).replace(/\/+$/, ""),
    internalApiKey:
      overrides.internalApiKey ??
      process.env.INTERNAL_API_KEY ??
      "vaani-internal-dev-key",
    sessionSecret: rawSessionSecret,
    sessionTtlMs: overrides.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000,
    devAuthBypass: !isProduction && (overrides.devAuthBypass ?? devBypassFlag),
    oauthRedirectBaseUrl: (
      overrides.oauthRedirectBaseUrl ??
      process.env.OAUTH_REDIRECT_BASE_URL ??
      process.env.API_URL ??
      "http://127.0.0.1:4100"
    ).replace(/\/+$/, ""),
    googleClientId: (
      overrides.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? ""
    ).trim(),
    googleClientSecret: (
      overrides.googleClientSecret ?? process.env.GOOGLE_CLIENT_SECRET ?? ""
    ).trim(),
    githubClientId: (
      overrides.githubClientId ?? process.env.GITHUB_CLIENT_ID ?? ""
    ).trim(),
    githubClientSecret: (
      overrides.githubClientSecret ?? process.env.GITHUB_CLIENT_SECRET ?? ""
    ).trim(),
    auditionRateLimitMax: overrides.auditionRateLimitMax ?? 15,
    auditionRateLimitWindowMs: overrides.auditionRateLimitWindowMs ?? 60_000,
    auditionTtlMs: overrides.auditionTtlMs ?? 15 * 60_000,
    trustProxy:
      overrides.trustProxy ??
      (process.env.TRUST_PROXY ?? "false").trim().toLowerCase() === "true",
  };
}
