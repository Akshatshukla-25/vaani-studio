import type {
  AccountExportResponse,
  AdminAuditEventDto,
  AdminDatasetDto,
  AdminListAuditEventsResponse,
  AdminTrainingRunDto,
  ApprovalStatus,
  ApproveTrainingRunRequest,
  AudioContentType,
  AudioFormat,
  CastCharacterProfile,
  CastDto,
  ConsentStatus,
  CreateCastRequest,
  CreateGenerationRequest,
  CreateProjectRequest,
  CreateTrainingRunRequest,
  DeleteAccountResponse,
  DevLoginRequest,
  EngineType,
  GenerationDto,
  GenerationStatus,
  ListCastsResponse,
  ListGenerationsQuery,
  ListGenerationsResponse,
  ListModelsQuery,
  ListModelsResponse,
  ListProjectsResponse,
  ListVoicesQuery,
  ListVoicesResponse,
  MeResponse,
  ModelStatus,
  ModelVersionDto,
  NarratorConfig,
  ProjectCastConfig,
  ProjectDto,
  SubscriptionDto,
  SubscriptionPlan,
  SubscriptionStatus,
  TrainingMetrics,
  TrainingRunConfig,
  TrainingStatus,
  UpdateAccountRequest,
  UpdateCastRequest,
  UpdateProjectRequest,
  UsageBalanceDto,
  UsageLedgerEntryDto,
  UsageLedgerKind,
  UsageSummaryResponse,
  UserProfileDto,
  UserRole,
  VoiceBlendComponent,
  VoiceDto,
  VoiceGender,
} from "@vaani/contracts";

export type {
  AccountExportResponse,
  AdminAuditEventDto,
  AdminDatasetDto,
  AdminListAuditEventsResponse,
  AdminTrainingRunDto,
  ApprovalStatus,
  ApproveTrainingRunRequest,
  AudioContentType,
  AudioFormat,
  CastCharacterProfile,
  CastDto,
  ConsentStatus,
  CreateCastRequest,
  CreateGenerationRequest,
  CreateProjectRequest,
  CreateTrainingRunRequest,
  DeleteAccountResponse,
  DevLoginRequest,
  EngineType,
  GenerationDto,
  GenerationStatus,
  ListCastsResponse,
  ListGenerationsQuery,
  ListGenerationsResponse,
  ListModelsQuery,
  ListModelsResponse,
  ListProjectsResponse,
  ListVoicesQuery,
  ListVoicesResponse,
  MeResponse,
  ModelStatus,
  ModelVersionDto,
  NarratorConfig,
  ProjectCastConfig,
  ProjectDto,
  SubscriptionDto,
  SubscriptionPlan,
  SubscriptionStatus,
  TrainingMetrics,
  TrainingRunConfig,
  TrainingStatus,
  UpdateAccountRequest,
  UpdateCastRequest,
  UpdateProjectRequest,
  UsageBalanceDto,
  UsageLedgerEntryDto,
  UsageLedgerKind,
  UsageSummaryResponse,
  UserProfileDto,
  UserRole,
  VoiceBlendComponent,
  VoiceDto,
  VoiceGender,
};

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  checks: {
    postgres: boolean;
    redis: boolean;
    s3: boolean;
    inference: string;
    kokoroLoaded: boolean;
  };
  timestamp: string;
}

export interface AuthProvidersResponse {
  google: boolean;
  github: boolean;
  devSandboxEnabled: boolean;
  devSandboxAccounts: string[];
  authenticated?: boolean;
}

export interface LogoutResponse {
  ok: boolean;
}

export interface PublicAuditionRequest {
  text: string;
  voiceId?: string;
  language?: string;
  speed?: number;
  format?: AudioFormat;
}

export interface PublicAuditionResponse {
  key: string;
  audioUrl: string;
  contentType: AudioContentType;
  durationMs: number;
  waveformPeaks: number[];
  voiceId: string;
  modelVersion: string;
  expiresInSec: number;
}

export interface CatalogModelsQuery extends Partial<ListModelsQuery> {
  language?: string;
}

export interface CatalogModelsResponse extends ListModelsResponse {
  supportedLanguages: string[];
}

export interface CatalogVoicesQuery extends Partial<ListVoicesQuery> {
  gender?: "FEMALE" | "MALE" | "NEUTRAL";
  featured?: boolean;
  q?: string;
}

export interface ExtendedListGenerationsQuery
  extends Partial<ListGenerationsQuery> {
  modelVersionId?: string;
  q?: string;
}

export interface ExtendedUsageSummaryResponse extends UsageSummaryResponse {
  computeMs?: number;
}

export interface DeletedResourceResponse {
  deleted: boolean;
  id: string;
}

export interface ApproveTrainingRunResponse {
  trainingRun: AdminTrainingRunDto;
  modelVersion: ModelVersionDto | null;
  voice: VoiceDto | null;
}

export interface DeployModelResponse {
  model: ModelVersionDto;
  voice: VoiceDto | null;
  registration: {
    registered: boolean;
    slug: string;
    engineType: EngineType;
  };
}

export interface AdminAuditQuery {
  limit?: number;
  offset?: number;
  cursor?: string;
  action?: string;
  targetType?: string;
  actorId?: string;
}

export class VaaniApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;
  readonly retryAfterSec?: number;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
    retryAfterSec?: number;
  }) {
    super(params.message);
    this.name = "VaaniApiError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
    this.retryAfterSec = params.retryAfterSec;
  }
}

function buildQuery(
  params?: Record<string, string | number | boolean | undefined | null>,
): string {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

async function requestJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  let payload: unknown = null;
  if (contentType.includes("application/json")) {
    payload = await response.json().catch(() => null);
  } else {
    const text = await response.text().catch(() => "");
    payload = text ? { message: text } : null;
  }

  if (!response.ok) {
    const errBody =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      payload.error &&
      typeof payload.error === "object"
        ? (payload.error as Record<string, unknown>)
        : null;

    const retryHeader = response.headers.get("Retry-After");
    const retryAfterSec = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;

    throw new VaaniApiError({
      status: response.status,
      code:
        typeof errBody?.code === "string"
          ? errBody.code
          : `HTTP_${response.status}`,
      message:
        typeof errBody?.message === "string"
          ? errBody.message
          : response.statusText || "Request failed",
      details: errBody?.details,
      requestId:
        typeof errBody?.requestId === "string" ? errBody.requestId : undefined,
      retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
    });
  }

  return payload as T;
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw) return "/studio";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\r") ||
    trimmed.includes("\n")
  ) {
    return "/studio";
  }
  return trimmed;
}

export function getOAuthLoginUrl(
  provider: "google" | "github",
  returnTo = "/studio",
): string {
  const safeReturnTo = sanitizeReturnTo(returnTo);
  return `/api/auth/${provider}?returnTo=${encodeURIComponent(safeReturnTo)}`;
}

export function getGenerationAudioUrl(
  generationId: string,
  download = false,
): string {
  const base = `/api/generations/${encodeURIComponent(generationId)}/audio`;
  return download ? `${base}?download=1` : base;
}

export function getTrainingSampleAudioUrl(
  runId: string,
  filename: string,
): string {
  return `/api/admin/training-runs/${encodeURIComponent(runId)}/samples/${encodeURIComponent(filename)}`;
}

export const api = {
  // Health & Public Audition
  health(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/health");
  },

  listPublicVoices(): Promise<ListVoicesResponse> {
    return requestJson<ListVoicesResponse>("/api/public/voices");
  },

  createPublicAudition(
    body: PublicAuditionRequest,
  ): Promise<PublicAuditionResponse> {
    return requestJson<PublicAuditionResponse>("/api/public/audition", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  // Auth & Session
  getAuthProviders(): Promise<AuthProvidersResponse> {
    return requestJson<AuthProvidersResponse>("/api/auth/providers");
  },

  devLogin(body: DevLoginRequest): Promise<MeResponse> {
    return requestJson<MeResponse>("/api/auth/dev-login", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  logout(): Promise<LogoutResponse> {
    return requestJson<LogoutResponse>("/api/auth/logout", {
      method: "POST",
    });
  },

  // Account & Usage
  getMe(): Promise<MeResponse> {
    return requestJson<MeResponse>("/api/me");
  },

  updateMe(body: UpdateAccountRequest): Promise<MeResponse> {
    return requestJson<MeResponse>("/api/me", {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },

  exportAccount(): Promise<AccountExportResponse> {
    return requestJson<AccountExportResponse>("/api/account/export");
  },

  deleteAccount(): Promise<DeleteAccountResponse> {
    return requestJson<DeleteAccountResponse>("/api/account", {
      method: "DELETE",
    });
  },

  getUsage(): Promise<ExtendedUsageSummaryResponse> {
    return requestJson<ExtendedUsageSummaryResponse>("/api/usage");
  },

  // Catalog
  listModels(query?: CatalogModelsQuery): Promise<CatalogModelsResponse> {
    return requestJson<CatalogModelsResponse>(
      `/api/models${buildQuery(query as Record<string, string | number | boolean | undefined>)}`,
    );
  },

  listVoices(query?: CatalogVoicesQuery): Promise<ListVoicesResponse> {
    return requestJson<ListVoicesResponse>(
      `/api/voices${buildQuery(query as Record<string, string | number | boolean | undefined>)}`,
    );
  },

  // Projects & Casts
  listProjects(): Promise<ListProjectsResponse> {
    return requestJson<ListProjectsResponse>("/api/projects");
  },

  createProject(body: CreateProjectRequest): Promise<ProjectDto> {
    return requestJson<ProjectDto>("/api/projects", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  getProject(id: string): Promise<ProjectDto> {
    return requestJson<ProjectDto>(
      `/api/projects/${encodeURIComponent(id)}`,
    );
  },

  updateProject(id: string, body: UpdateProjectRequest): Promise<ProjectDto> {
    return requestJson<ProjectDto>(
      `/api/projects/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(body),
      },
    );
  },

  deleteProject(id: string): Promise<DeletedResourceResponse> {
    return requestJson<DeletedResourceResponse>(
      `/api/projects/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    );
  },

  listProjectCasts(projectId: string): Promise<ListCastsResponse> {
    return requestJson<ListCastsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/casts`,
    );
  },

  createProjectCast(
    projectId: string,
    body: Omit<CreateCastRequest, "projectId">,
  ): Promise<CastDto> {
    return requestJson<CastDto>(
      `/api/projects/${encodeURIComponent(projectId)}/casts`,
      {
        method: "POST",
        body: JSON.stringify({ ...body, projectId }),
      },
    );
  },

  updateCast(castId: string, body: UpdateCastRequest): Promise<CastDto> {
    return requestJson<CastDto>(`/api/casts/${encodeURIComponent(castId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },

  deleteCast(castId: string): Promise<DeletedResourceResponse> {
    return requestJson<DeletedResourceResponse>(
      `/api/casts/${encodeURIComponent(castId)}`,
      {
        method: "DELETE",
      },
    );
  },

  // Generations
  createGeneration(body: CreateGenerationRequest): Promise<GenerationDto> {
    const headers: Record<string, string> = {};
    if (body.idempotencyKey) {
      headers["Idempotency-Key"] = body.idempotencyKey;
    }
    return requestJson<GenerationDto>("/api/generations", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  },

  listGenerations(
    query?: ExtendedListGenerationsQuery,
  ): Promise<ListGenerationsResponse> {
    return requestJson<ListGenerationsResponse>(
      `/api/generations${buildQuery(query as Record<string, string | number | boolean | undefined>)}`,
    );
  },

  getGeneration(id: string): Promise<GenerationDto> {
    return requestJson<GenerationDto>(
      `/api/generations/${encodeURIComponent(id)}`,
    );
  },

  cancelGeneration(id: string): Promise<GenerationDto> {
    return requestJson<GenerationDto>(
      `/api/generations/${encodeURIComponent(id)}/cancel`,
      {
        method: "POST",
      },
    );
  },

  deleteGeneration(id: string): Promise<DeletedResourceResponse> {
    return requestJson<DeletedResourceResponse>(
      `/api/generations/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
    );
  },

  // Admin / Model Lab
  admin: {
    listDatasets(): Promise<{ datasets: AdminDatasetDto[] }> {
      return requestJson<{ datasets: AdminDatasetDto[] }>(
        "/api/admin/datasets",
      );
    },

    listTrainingRuns(): Promise<{ trainingRuns: AdminTrainingRunDto[] }> {
      return requestJson<{ trainingRuns: AdminTrainingRunDto[] }>(
        "/api/admin/training-runs",
      );
    },

    createTrainingRun(
      body: CreateTrainingRunRequest,
    ): Promise<AdminTrainingRunDto> {
      return requestJson<AdminTrainingRunDto>("/api/admin/training-runs", {
        method: "POST",
        body: JSON.stringify(body),
      });
    },

    getTrainingRun(id: string): Promise<AdminTrainingRunDto> {
      return requestJson<AdminTrainingRunDto>(
        `/api/admin/training-runs/${encodeURIComponent(id)}`,
      );
    },

    approveTrainingRun(
      id: string,
      body: ApproveTrainingRunRequest,
    ): Promise<ApproveTrainingRunResponse> {
      return requestJson<ApproveTrainingRunResponse>(
        `/api/admin/training-runs/${encodeURIComponent(id)}/approve`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      );
    },

    listModels(): Promise<{ models: ModelVersionDto[] }> {
      return requestJson<{ models: ModelVersionDto[] }>("/api/admin/models");
    },

    deployModel(idOrSlug: string): Promise<DeployModelResponse> {
      return requestJson<DeployModelResponse>(
        `/api/admin/models/${encodeURIComponent(idOrSlug)}/deploy`,
        {
          method: "POST",
        },
      );
    },

    listAuditEvents(
      query?: AdminAuditQuery,
    ): Promise<AdminListAuditEventsResponse> {
      return requestJson<AdminListAuditEventsResponse>(
        `/api/admin/audit-events${buildQuery(query as Record<string, string | number | boolean | undefined>)}`,
      );
    },
  },
};
