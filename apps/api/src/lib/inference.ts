import {
  INTERNAL_API_KEY_HEADER,
  InferenceHealthResponseSchema,
  InternalRegisterModelResponseSchema,
  normalizeInferenceSynthesizeResponse,
  type InferenceHealthResponse,
  type InternalRegisterModelResponse,
  type SynthesisResult,
  type VoiceBlendComponent,
} from "@vaani/contracts";
import type { ApiConfig } from "../config.js";
import { HttpError } from "../errors.js";

export interface SynthesizeInput {
  text: string;
  voiceId: string;
  modelVersion: string;
  language: string;
  speed: number;
  format: "mp3" | "wav";
  blendSpec?: VoiceBlendComponent[];
  generationId?: string;
  outputPrefix?: string;
}

export interface RegisterModelInput {
  slug: string;
  voiceSlug: string;
  storageKey: string;
  baseVoice: string;
  checksumSha256: string;
  displayName?: string | null;
  description?: string | null;
  version?: string;
  language?: string;
  supportedLanguages?: string[];
  status?: string;
}

export interface InferenceClient {
  health(): Promise<InferenceHealthResponse | null>;
  synthesize(input: SynthesizeInput): Promise<SynthesisResult>;
  registerModel(input: RegisterModelInput): Promise<InternalRegisterModelResponse>;
}

export class HttpInferenceClient implements InferenceClient {
  private readonly baseUrl: string;
  private readonly internalApiKey: string;

  constructor(config: ApiConfig) {
    this.baseUrl = config.inferenceUrl;
    this.internalApiKey = config.internalApiKey;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.internalApiKey) {
      h[INTERNAL_API_KEY_HEADER] = this.internalApiKey;
    }
    return h;
  }

  async health(): Promise<InferenceHealthResponse | null> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) return null;
      const json = await res.json();
      return InferenceHealthResponseSchema.parse(json);
    } catch {
      return null;
    }
  }

  async synthesize(input: SynthesizeInput): Promise<SynthesisResult> {
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.baseUrl}/internal/synthesize`, {
        method: "POST",
        headers: this.headers(),
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          text: input.text,
          voice_id: input.voiceId,
          model_version: input.modelVersion,
          language: input.language,
          speed: input.speed,
          format: input.format,
          blend_spec: input.blendSpec,
          generation_id: input.generationId,
          output_prefix: input.outputPrefix ?? "audio",
        }),
      });
    } catch (err) {
      throw new HttpError(
        502,
        "INFERENCE_UNREACHABLE",
        "Speech inference service is unreachable",
        err instanceof Error ? err.message : undefined,
      );
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      let detail = bodyText;
      try {
        const parsed = JSON.parse(bodyText) as { detail?: string };
        if (parsed.detail) detail = parsed.detail;
      } catch {
        // leave plain text
      }
      if (res.status >= 400 && res.status < 500) {
        throw new HttpError(
          res.status === 404 ? 404 : 400,
          "INFERENCE_REJECTED",
          detail || "Inference rejected synthesis request",
        );
      }
      throw new HttpError(
        502,
        "INFERENCE_FAILED",
        detail || `Inference returned status ${res.status}`,
      );
    }

    const json = await res.json();
    return normalizeInferenceSynthesizeResponse(json);
  }

  async registerModel(
    input: RegisterModelInput,
  ): Promise<InternalRegisterModelResponse> {
    let res: globalThis.Response;
    try {
      res = await fetch(`${this.baseUrl}/internal/models/register`, {
        method: "POST",
        headers: this.headers(),
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          slug: input.slug,
          voice_slug: input.voiceSlug,
          storage_key: input.storageKey,
          base_voice: input.baseVoice,
          checksum_sha256: input.checksumSha256,
          display_name: input.displayName ?? input.slug,
          description: input.description ?? undefined,
          version: input.version ?? "1.0.0",
          language: input.language ?? "en-us",
          supported_languages: input.supportedLanguages,
          status: input.status ?? "DEPLOYED",
        }),
      });
    } catch (err) {
      throw new HttpError(
        502,
        "INFERENCE_UNREACHABLE",
        "Speech inference service is unreachable for model registration",
        err instanceof Error ? err.message : undefined,
      );
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      let detail = bodyText;
      try {
        const parsed = JSON.parse(bodyText) as { detail?: string };
        if (parsed.detail) detail = parsed.detail;
      } catch {
        // leave plain text
      }
      throw new HttpError(
        res.status >= 400 && res.status < 500 ? 400 : 502,
        "INFERENCE_REGISTER_FAILED",
        detail || `Inference registration failed with status ${res.status}`,
      );
    }

    const json = await res.json();
    return InternalRegisterModelResponseSchema.parse(json);
  }
}
