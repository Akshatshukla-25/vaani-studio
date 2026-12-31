# Vaani Studio Architecture

Vaani Studio is a multi-tier speech synthesis, multi-cast audio production, and fine-tuning platform built around a unified TypeScript + Python contract boundary. It serves pretrained **Kokoro-82M** voices and **Manhwa/Aniflow** speaker blends (**Engine A**) alongside fine-tuned acoustic and spectral-style checkpoints (**Engine B**) from a single synthesis runtime and governance-gated control plane.

---

## 1. High-Level System Topology

```mermaid
flowchart LR
  User["Creator / Admin Browser (:5173)"] -->|"HTTPS + Cookies"| API["@vaani/api Express REST (:4100)"]
  API -->|"Prisma SQL"| PG[("PostgreSQL 16 (:5440)")]
  API -->|"Enqueue Jobs"| Redis[("Redis 7 BullMQ (:6389)")]
  API -->|"S3 GetObject / Range 206"| MinIO[("MinIO S3 (:9100 / :9101) — vaani-storage")]
  API -->|"Internal Synthesize & Register"| Inf["FastAPI Inference (:8100)\nEngine A + Engine B"]

  Redis -->|"audio-generation (concurrency 2)"| Worker["@vaani/worker BullMQ Runtime"]
  Redis -->|"training-run (concurrency 1)"| Worker

  Worker -->|"POST /internal/synthesize"| Inf
  Worker -->|"Spawn python -m vaani_training.run_pipeline"| Train["services/training\nPyTorch + SciPy + Kokoro"]
  Worker -->|"Prisma State + UsageLedger + AuditEvent"| PG

  Inf -->|"PutObject Audio / GetObject Bundles"| MinIO
  Train -->|"PutObject bundle.tar.gz + A/B WAVs"| MinIO
```

---

## 2. Unified `SpeechEngine` Abstraction

The shared contract package (`packages/contracts`, published as `@vaani/contracts`) defines a single provider-agnostic interface for speech synthesis across engines:

### TypeScript Contract (`packages/contracts/src/speech.ts`)

- **`SpeechEngine`**:
  - `readonly engineType: "ENGINE_A" | "ENGINE_B"`
  - `readonly modelSlug: string`
  - `synthesize(request: SynthesisRequest): Promise<SynthesisResult>`
  - `listVoices(): Promise<VoiceSummary[]>`
  - `health(): Promise<SpeechEngineHealth>`
- **`SynthesisRequestSchema`**:
  - `text`: trimmed string, `1..5000` characters
  - `voiceId`: string (`1..128`), optional `modelVersionId` / `modelSlug`
  - `language`: canonical language code (default `"en-us"`)
  - `speed`: float in `[0.5, 2.0]` (default `1.0`)
  - `format`: `"mp3"` | `"wav"` (default `"mp3"`)
  - `blendSpec`: optional array of `2..6` `{ voiceId, weight }` components whose weights sum to `~1.0` (`±0.05`)
  - Optional tracking metadata: `generationId`, `projectId`, `idempotencyKey`
- **`SynthesisResultSchema`**:
  - `storageKey`: validated relative S3 object key (never a raw filesystem path or public bucket URL)
  - `contentType`: `"audio/mpeg"` | `"audio/wav"`
  - `durationMs`: non-negative integer computed from the encoded & decoded output waveform
  - `waveformPeaks`: array of normalized floats (`[0.0, 1.0]`), `64` bins emitted by inference
  - `modelVersion`, `processingMs`: optional execution telemetry

### Cross-Language Wire Bridge (`packages/contracts/src/inference.ts`)

Node callers (`apps/api/src/lib/inference.ts` and `apps/worker/src/processors/audioGeneration.ts`) communicate with Python FastAPI (`services/inference/app/schemas.py`) over `X-Vaani-Internal-Key` using explicit Zod-validated translators:

- `toPythonSynthesizeRequest(...)` maps camelCase TypeScript fields to Python `SynthesizeRequest` (`voice_id`, `model_version`, `blend_spec`, `generation_id`, `output_prefix`).
- `normalizeInferenceSynthesizeResponse(...)` accepts either camelCase or FastAPI's snake_case `SynthesizeResponse` (`storage_key`, `content_type`, `duration_ms`, `waveform_peaks`, `model_version`, `voice_id`, `language`, `sample_rate`, `size_bytes`, `processing_ms`) and normalizes it back into `SynthesisResult`.

### Python Execution Dispatch (`services/inference/app/service.py`)

`InferenceService` routes every `POST /internal/synthesize` call through a single bounded execution pipeline:

1. **Concurrency Bound**: Acquires an `asyncio.Semaphore(settings.max_concurrency)` (default `min(4, max(2, cpu_count // 2))`) and dispatches blocking ONNX/DSP work into a `ThreadPoolExecutor` (`thread_name_prefix="vaani-tts"`).
2. **Engine Dispatch**:
   - If `model_version == "kokoro-82m-v1.0"`, invokes `KokoroEngineA.resolve_style(...)` and `KokoroEngineA.synthesize_with_style(...)`.
   - Otherwise, resolves an allowlisted model from `EngineBRegistry.get_model(model_version)` and invokes `EngineBRegistry.synthesize(...)`.
3. **Shared Audio Mastering (`services/inference/app/audio_processing.py`)**:
   - Optionally shifts pitch (`asetrate` + `aresample` + `atempo`) when `abs(pitch_shift_semitones) > 0.01`.
   - Normalizes loudness with `ffmpeg` `loudnorm=I={target_lufs}:TP=-1.5:LRA=11` (`-16.0` LUFS for Engine A, checkpoint `target_lufs` for Engine B), downmixed to mono at `24000` Hz.
   - Encodes to MP3 (`libmp3lame -qscale:a 2`) or WAV (`pcm_s16le`).
   - Decodes the final output (`soundfile` with `ffmpeg` `f32le` fallback) to measure true `duration_ms` and compute `64` normalized peak bins (`compute_waveform_peaks`).
4. **Private Storage Upload (`services/inference/app/storage.py`)**:
   - Validates `output_prefix` + `file_stem` with `validate_storage_key` and uploads bytes to private MinIO S3 (`vaani-storage`), or to `LOCAL_STORAGE_DIR` when `S3_ENDPOINT` is unset in offline tests.

---

## 3. Engine A vs. Engine B Architecture

| Dimension | Engine A (`kokoro-82m-v1.0`) | Engine B (`vaani-acoustic-v1`, custom runs) |
| --- | --- | --- |
| **Implementation** | `KokoroEngineA` (`services/inference/app/engine_a.py`) | `EngineBRegistry` (`services/inference/app/engine_b.py`) + `EngineBAdaptationModule` (`services/training/vaani_training/train.py`) |
| **Weights & Artifacts** | Pretrained `kokoro-v1.0.onnx` (82M params) + `voices-v1.0.bin` loaded once in FastAPI `lifespan` | Versioned `vaani-engine-b-v1` bundles (`bundle.tar.gz` -> `config.json` + `weights.npz`, verified by SHA-256) |
| **Voice Space** | 54 base voices + 3 precomputed Manhwa blends + dynamic `blendSpec` (`2..6` voices) | Adapted `(510, 1, 256)` style vector + `style_delta` residual (`max_norm = 0.35`) over Kokoro style manifold |
| **Acoustic Shaping** | Neutral `loudnorm` (`-16.0` LUFS), user speed `[0.5, 2.0]` | 16-band log10-frequency rFFT EQ (`80 Hz..11.5 kHz`, `[-6, +6]` dB), DC removal, `0.98` tanh soft peak limiter, `speed * speed_multiplier`, checkpoint `target_lufs` |
| **Languages** | 9 canonical espeak-ng languages (`en-us`, `en-gb`, `es`, `fr-fr`, `hi`, `it`, `ja`, `pt-br`, `cmn`) | Model-configured `supported_languages` normalized onto espeak-ng codes |
| **Activation & Lifecycle** | Built-in `DEPLOYED` singleton at startup | `EVALUATING` -> admin `APPROVED` -> `DEPLOYED` via hot `POST /internal/models/register` (no process restart) |

### Engine A Reliability & Aniflow Continuity

`KokoroEngineA` carries forward and hardens the production patches verified in Aniflow for `kokoro-onnx==0.4.7`:
1. **Singleton Initialization**: Loaded once during FastAPI `lifespan` under `_init_lock` and `_np_load_lock` with a temporary `numpy.load(..., allow_pickle=True)` patch that unpacks 0-d object arrays cleanly and immediately restores `numpy.load`.
2. **Style Tensor Shape Normalization**: Patches `_style_for` (1D -> `(1, D)` reshape) and `_create_audio` (`normalize_style_tensor` to `(510, 1, 256)` `float32`) so 1D, 2D, and 3D embeddings execute reliably.
3. **Serialized `espeak-ng` Phonemization**: `espeak-ng` uses process-global C state via `ctypes`, so `KokoroEngineA.synthesize_with_style` guards `kokoro.tokenizer.phonemize(text, lang)` with `_phonemize_lock` before running concurrent ONNX Runtime sessions (`kokoro.create(..., is_phonemes=True)`).
4. **Verified Language Normalization (`services/inference/app/voices.py`)**: `kokoro-onnx==0.4.7` (`espeakng_loader`) raises `RuntimeError` on bare `"fr"` and `"zh"`. Vaani automatically maps caller inputs via `LANGUAGE_ALIAS_MAP` (`"fr" -> "fr-fr"`, `"zh" / "zh-cn" -> "cmn"`, `"en" -> "en-us"`, `"pt" -> "pt-br"`, `"hi-in" -> "hi"`).
5. **Manhwa / Aniflow Storyteller Blends**: Precomputed at startup in `_blend_cache` and seeded in PostgreSQL:
   - `am_adam_michael`: `0.60 am_adam + 0.40 am_michael` (YouTube Storyteller)
   - `am_adam_puck`: `0.65 am_adam + 0.35 am_puck` (Comedy Narrator)
   - `am_adam_fenrir`: `0.60 am_adam + 0.40 am_fenrir` (Dramatic Narrator)
   - Dynamic `blendSpec` arrays (`2..6` active Engine A base voices) are computed on demand with `compute_weighted_style`.

### Engine B Checkpoint & Dynamic Registration

Training (`services/training`) exports bundles conforming to `vaani-engine-b-v1`:
- **`weights.npz`** (deterministic Zip, `allow_pickle=False`, all `float32`):
  - `style_vector` `(510, 1, 256)`
  - `style_vector_256` `(256,)`
  - `style_delta` `(510, 1, 256)`
  - `eq_freq_hz` `(16,)` — `[80, 125, 200, 315, 500, 800, 1250, 2000, 2800, 3500, 4500, 5600, 7000, 8500, 10000, 11500]`
  - `eq_gains_db` `(16,)` clamped to `[-6.0, 6.0]` dB
  - `prosody_params` `(4,)` — `[speed_multiplier, pitch_shift_semitones, target_lufs, output_gain_db]`
- **`config.json`**: `format_version`, `model_slug`, `voice_slug`, `base_model`, `base_voice`, `blend_voices`, `language`, `supported_languages`, `sample_rate` (`24000`), `weights_sha256`, and `acoustic_eq`.
- **`apply_acoustic_eq`**: Computes `np.fft.rfft` over the 24 kHz waveform, interpolates `eq_gains_db + output_gain_db` linearly in `log10(freq)` across `eq_freq_hz`, zeroes the DC bin (`curve[0] = 0.0`), applies `irfft`, and engages a `0.98` `tanh` soft peak limiter if `peak > 0.98`.

When an admin deploys an approved model via `POST /api/admin/models/:id/deploy`, `apps/api` calls FastAPI `POST /internal/models/register`. `EngineBRegistry` downloads `bundle.tar.gz` from MinIO S3 (or safe local roots), verifies `sha256(archive_bytes) == checksum_sha256`, extracts **only** `config.json` and `weights.npz` through `safe_extract_tar_gz`, and hot-swaps the model into `_models` and `_voice_to_model` under an `RLock` with zero downtime.

---

## 4. Separation of Inference & Training BullMQ Queues

`apps/api` (`BullMqManager` in `apps/api/src/lib/queues.ts`) and `apps/worker` (`startWorkers` in `apps/worker/src/worker.ts`) strictly isolate real-time audio synthesis from batch training over Redis (`6389`):

| Property | `audio-generation` Queue | `training-run` Queue |
| --- | --- | --- |
| **Queue Constant** | `AUDIO_GENERATION_QUEUE = "audio-generation"` | `TRAINING_RUN_QUEUE = "training-run"` |
| **Producer Route** | `POST /api/generations` (job name `"synthesize"`, `jobId = generationId`) | `POST /api/admin/training-runs` (job name `"train-engine-b"`, `jobId = trainingRunId`) |
| **Worker Concurrency** | `2` (`WORKER_AUDIO_CONCURRENCY`, default `2`) | `1` (`trainingConcurrency = 1`, serialized) |
| **Retry Policy** | `attempts: 2`, exponential backoff (`1500ms`), `removeOnComplete: 200`, `removeOnFail: 500` | `attempts: 1`, `removeOnComplete: 100`, `removeOnFail: 200` |
| **Timeout** | `120_000ms` HTTP timeout to FastAPI `/internal/synthesize` | `600_000ms` subprocess timeout (`SIGTERM`) |
| **Execution Mode** | HTTP POST to FastAPI singleton (`KokoroEngineA` / `EngineBRegistry`) | Subprocess `services/training/.venv/bin/python -m vaani_training.run_pipeline` |
| **Failure Handling** | `4xx` (except `429`) throws `UnrecoverableError` immediately; final failure marks `FAILED` and writes `UsageLedger(REFUND)` | Marks `TrainingRun.status = "FAILED"`, writes error into `metrics` and logs `AuditEvent(TRAINING_RUN_FAILED)` |

### Why Queue Separation Matters

1. **Latency Isolation**: `training-run` invokes Kokoro synthesis across training/validation clips, runs 45 epochs of PyTorch `AdamW`, synthesizes A/B `.wav` evaluations, and archives `.tar.gz` bundles. Keeping it on a separate `concurrency: 1` queue ensures user-facing `audio-generation` jobs never queue behind multi-minute training jobs.
2. **Independent Failure & Billing Semantics**: `audio-generation` jobs hold an active `UsageLedger(RESERVE)` that must settle (`SETTLE`) or refund (`REFUND`) cleanly on retries/cancellations, whereas `training-run` jobs never retry automatically (`attempts: 1`) and never auto-promote checkpoints (`approvalStatus = "PENDING"`, `ModelVersion.status = "EVALUATING"`).

---

## 5. Private S3 (MinIO) Storage Flow

MinIO runs on host port `9100` (S3 API) and `9101` (Admin Console), initialized by `infra/minio/init-bucket.sh` with `mc anonymous set none vaani/vaani-storage`. **No objects are publicly readable, and clients never receive direct S3 URLs or presigned bucket credentials.**

```
1. Synthesis / Training Write Path
   FastAPI Inference or vaani_training
     └─► validate_storage_key()
     └─► PutObject (bucket: vaani-storage, path-style S3v4)
           ├── generations/<generationId>.<mp3|wav>
           ├── public-auditions/<uuid>.<mp3|wav>
           └── models/engine-b/<modelSlug>/<runId>/{bundle.tar.gz,config.json,weights.npz,checkpoint.json,model_card.md,eval_report.json,samples/*.wav}

2. Authenticated & Public Read Path (Proxy Streaming via @vaani/api)
   Browser <audio> / UI
     ├─► GET /api/generations/:id/audio          (checks session + userId === owner + status === COMPLETED)
     ├─► GET /api/public/audition/:key           (checks ^aud_[a-f0-9]{32}$ + in-memory 15-min TTL map)
     └─► GET /api/admin/training-runs/:id/samples/:filename (checks ADMIN role + ^[a-zA-Z0-9._-]+\.wav$ in run.sampleAudioKeys)
           │
           ▼
   S3ObjectStorage.getObjectRange() (`apps/api/src/lib/s3.ts`)
     ├─► validateStorageKey()
     ├─► HeadObjectCommand -> ContentLength, ContentType
     ├─► parseByteRange("bytes=start-end", totalSize) -> 416 if unsatisfiable
     └─► GetObjectCommand (optional Range) -> pipeAudioResponse()
           ├── Status 200 or 206 Partial Content
           ├── Accept-Ranges: bytes, Content-Range, Content-Length
           ├── Content-Disposition: inline|attachment; filename="..."
           ├── Cache-Control: private, max-age=300
           └── X-Content-Type-Options: nosniff
```

---

## 6. Database ER Design (`packages/database/prisma/schema.prisma`)

PostgreSQL 16 hosts 13 Prisma models across identity/RBAC, studio projects, speech catalog, metered billing, model training governance, and audit logging.

```mermaid
erDiagram
  User ||--o{ OAuthAccount : "links"
  User ||--o{ Session : "authenticates"
  User ||--o| Subscription : "subscribes"
  User ||--o{ UsageLedger : "accrues"
  User ||--o{ Project : "owns"
  User ||--o{ Generation : "requests"
  User ||--o{ TrainingRun : "creates"
  User ||--o{ AuditEvent : "triggers"

  Project ||--o{ Cast : "contains"
  Project ||--o{ Generation : "groups"
  Voice ||--o{ Project : "defaultVoice"
  ModelVersion ||--o{ Project : "defaultModelVersion"

  Voice ||--o{ Generation : "synthesizes"
  ModelVersion ||--o{ Generation : "executes"
  Generation ||--o{ UsageLedger : "settles_or_refunds"

  Dataset ||--o{ TrainingRun : "feeds"
  TrainingRun ||--o{ ModelVersion : "produces"

  User {
    string id PK
    string email UK
    UserRole role
    datetime deletedAt
  }
  OAuthAccount {
    string id PK
    string userId FK
    string provider
    string providerAccountId
  }
  Session {
    string id PK
    string userId FK
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt
  }
  Subscription {
    string id PK
    string userId FK
    SubscriptionPlan plan
    int monthlyCharQuota
  }
  UsageLedger {
    string id PK
    string userId FK
    string generationId FK
    UsageLedgerKind kind
    int characters
    int computeMs
  }
  Project {
    string id PK
    string ownerId FK
    string defaultVoiceId FK
    string defaultModelVersionId FK
    json castConfig
  }
  Cast {
    string id PK
    string projectId FK
    json narratorConfig
    json characters
  }
  Voice {
    string id PK
    string slug UK
    EngineType engine
    string language
    json blendSpec
    boolean isActive
  }
  ModelVersion {
    string id PK
    string slug UK
    EngineType engineType
    ModelStatus status
    string storageKey
    string checksumSha256
    string trainingRunId FK
  }
  Generation {
    string id PK
    string userId FK
    string projectId FK
    string voiceId FK
    string modelVersionId FK
    GenerationStatus status
    string storageKey
    string idempotencyKey UK
  }
  Dataset {
    string id PK
    string name
    string version
    ConsentStatus consentStatus
    string consentRecordKey
    string storageKey
  }
  TrainingRun {
    string id PK
    string datasetId FK
    string createdById FK
    TrainingStatus status
    ApprovalStatus approvalStatus
    string outputStorageKey
    string checksumSha256
  }
  AuditEvent {
    string id PK
    string actorId FK
    string action
    string targetType
    string targetId
  }
```

### Key Relational Constraints & Indexes

- **Uniqueness & Integrity**:
  - `OAuthAccount`: `@@unique([provider, providerAccountId])` guarantees deterministic identity binding per provider.
  - `Session`: `tokenHash` is `@unique` (stores `sha256(rawToken)` hex, never raw secrets).
  - `Generation`: `idempotencyKey` is `@unique`, enforcing DB-level replay safety alongside transactional `SELECT ... FOR UPDATE` locks on `User`.
  - `Dataset`: `@@unique([name, version])` with `onDelete: Restrict` from `TrainingRun` so training lineage cannot be orphaned.
  - `Voice` and `ModelVersion`: `onDelete: Restrict` from `Generation`, preserving synthesis provenance; `ModelVersion.slug` and `Voice.slug` are `@unique`.
- **Cascades**:
  - `User` deletion cascades to `OAuthAccount`, `Session`, `Project`, `Generation`, `UsageLedger`, `Subscription`, while `AuditEvent.actor` uses `onDelete: SetNull` to preserve compliance audit trails; soft-deletion via `DELETE /api/account` additionally anonymizes `User` PII and revokes all sessions inside a single transaction.
