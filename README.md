# Vaani Studio

**Multilingual Neural Speech Synthesis, Multi-Cast Story Production & Fine-Tuning Control Plane**

Vaani Studio is a production-grade voice synthesis and model-governance platform pairing **Kokoro-82M ONNX** (**Engine A**, including Aniflow Manhwa storyteller blends across 9 languages) with fine-tuned **Engine B** speaker-style and 16-band acoustic EQ checkpoints. Every audio render, dataset consent check, training run, and artifact deployment is governed by shared Zod/TypeScript and Pydantic contracts, PostgreSQL row-locked quota accounting, isolated BullMQ queues, and private MinIO S3 proxy streaming.

---

## Key Capabilities

- **Dual-Engine Unified `SpeechEngine` Runtime**:
  - **Engine A (`kokoro-82m-v1.0`)**: Pretrained 82M-parameter ONNX runtime serving **54 base voices** across 9 languages (`en-us`, `en-gb`, `es`, `fr-fr`, `hi`, `it`, `ja`, `pt-br`, `cmn`), **3 curated Manhwa/Aniflow storyteller blends** (`am_adam_michael`, `am_adam_puck`, `am_adam_fenrir`), and dynamic runtime multi-speaker `blendSpec` interpolation (`2..6` base voices).
  - **Engine B (`vaani-acoustic-v1`, custom runs)**: Reproducible PyTorch adaptation over Kokoro's 256-dim speaker-style manifold paired with 16-band log10-frequency rFFT EQ, ITU-R BS.1770-4 loudness normalization (`ffmpeg loudnorm`), and zero-restart hot registration (`POST /internal/models/register`).
- **Multi-Cast Studio & Metered Billing**: Project script workspace, narrator + character cast definitions (`Project`, `Cast`), idempotent generation dispatch (`idempotencyKey`), PostgreSQL `FOR UPDATE` transactional quota reservation (`RESERVE` / `SETTLE` / `REFUND`), and 64-bin real waveform peak telemetry.
- **Consent-Verified Fine-Tuning & Human Promotion Gate**: Dataset JSON-Schema + DB `VERIFIED` consent gates, blinded A/B evaluation (`spectralDistance`, `mcdProxy`, `loudnessLufs`, `rmsDb`, `snrDb`, `rtfLatency`), deterministic SHA-256 `bundle.tar.gz` exports, and strict admin promotion (`PENDING -> APPROVED -> DEPLOYED`).
- **Enterprise Security & Bauhaus Instrument UI**: OWASP OAuth 2.0 + PKCE (`S256`) + CSRF `state` with strict non-linking email rules, server-side `sha256(token)` sessions, RBAC-enforced `/api/admin/*`, private MinIO S3 HTTP `206` Range streaming, and the `@vaani/ui` Bauhaus Swiss-grid design system.

---

## System Architecture

```mermaid
flowchart LR
  Browser["Web Studio (:5173)\n@vaani/web + @vaani/ui"] -->|REST + HttpOnly Cookies| API["API Gateway (:4100)\n@vaani/api Express"]
  API -->|Prisma ORM| PG[("PostgreSQL 16 (:5440)")]
  API -->|BullMQ Jobs| Redis[("Redis 7 (:6389)")]
  API -->|Proxy Range Stream| MinIO[("MinIO S3 (:9100 / :9101)\nPrivate Bucket: vaani-storage")]
  API -->|X-Vaani-Internal-Key| Inf["Inference Service (:8100)\nFastAPI Engine A + Engine B"]

  Redis -->|audio-generation| Worker["Worker Service\n@vaani/worker BullMQ"]
  Redis -->|training-run| Worker

  Worker -->|POST /internal/synthesize| Inf
  Worker -->|python -m vaani_training.run_pipeline| Train["Training Pipeline\nservices/training (PyTorch)"]
  Worker -->|Ledger + Status| PG

  Inf -->|MP3/WAV PutObject\nBundle GetObject| MinIO
  Train -->|bundle.tar.gz + A/B WAVs| MinIO
```

### Architecture & Governance Deep Dives

- [Architecture Specification](docs/architecture.md) — `SpeechEngine` contracts, Engine A vs. Engine B internals, BullMQ queue separation, private S3 streaming, and 13-model ER design.
- [Model Evaluation & Governance](docs/model-evaluation.md) — `vaani_training` evaluation recipe, dataset consent gates, observed `vaani-acoustic-v1` baseline metrics (`eval_report.json`), and `PENDING -> APPROVED -> DEPLOYED` promotion workflow.
- [Security Architecture](docs/security.md) — OAuth 2.0 PKCE & non-linking email enforcement, `sha256(token)` sessions, `/api/admin/*` RBAC, private MinIO streaming, transactional quota/idempotency, voice-rights guardrails, and account deletion.

---

## Port Map

Configured in [`docker-compose.yml`](docker-compose.yml), [`.env.example`](.env.example), and [`infra/README.md`](infra/README.md):

| Service | Runtime / Image | Host Port | Container Port | Notes |
| --- | --- | --- | --- | --- |
| **Web Studio** (`@vaani/web`) | Vite + React (`apps/web`) | `5173` | — | Proxies `/api` and `/health` to `:4100` |
| **REST API** (`@vaani/api`) | Node 22+ Express (`apps/api`) | `4100` | — | Auth, RBAC, projects, quota, private S3 streaming |
| **Inference** (`services/inference`) | FastAPI + Uvicorn | `8100` | — | Engine A (`kokoro-82m-v1.0`) + Engine B checkpoints |
| **PostgreSQL 16** (`vaani-postgres`) | `postgres:16-alpine` | `5440` | `5432` | DB `vaani`, user `vaani` |
| **Redis 7** (`vaani-redis`) | `redis:7-alpine` (`--appendonly yes`) | `6389` | `6379` | Separate BullMQ queues (`audio-generation`, `training-run`) |
| **MinIO S3 API** (`vaani-minio`) | `pgsty/minio:latest` | `9100` | `9000` | Private bucket `vaani-storage` (`anonymous none`) |
| **MinIO Console** (`vaani-minio`) | `pgsty/minio:latest` | `9101` | `9001` | MinIO admin web UI |

---

## Local Kokoro-82M, Manhwa Blends & Engine B Setup

### 1. Pretrained Kokoro-82M Weights (Engine A)

By default, `.env.example`, `services/inference/app/config.py`, and `services/training/vaani_training/config.py` expect the Kokoro v1.0 ONNX model and speaker voice bank at:

```bash
KOKORO_MODEL_PATH="~/.local/share/kokoro/kokoro-v1.0.onnx"
KOKORO_VOICES_PATH="~/.local/share/kokoro/voices-v1.0.bin"
```

Verify the files exist before starting inference or training:

```bash
ls -lh ~/.local/share/kokoro/kokoro-v1.0.onnx ~/.local/share/kokoro/voices-v1.0.bin
```

`services/inference` runs strictly on **Engine A (Kokoro-82M)** and **Engine B (Vaani fine-tuned checkpoints)** (`ffmpeg` is required on `PATH` for loudness normalization and MP3/WAV encoding). Language tags are automatically normalized to verified `kokoro-onnx==0.4.7` / `espeakng_loader` codes (`fr -> fr-fr`, `zh/zh-cn -> cmn`, `en -> en-us`, `pt -> pt-br`, `hi-in -> hi`).

### 2. Curated Manhwa / Aniflow Voice Blends

Engine A precomputes the 3 Aniflow storyteller blends in `(510, 1, 256)` style space at startup (`services/inference/app/voices.py`) and seeds them in `packages/contracts/src/voices.ts` & `packages/database/src/seed.ts`:

| Voice Slug | Display Name | Blend Ratio |
| --- | --- | --- |
| `am_adam_michael` | YouTube Storyteller (60% Adam + 40% Michael) | `0.60 am_adam` + `0.40 am_michael` |
| `am_adam_puck` | Comedy Narrator (65% Adam + 35% Puck) | `0.65 am_adam` + `0.35 am_puck` |
| `am_adam_fenrir` | Dramatic Narrator (60% Adam + 40% Fenrir) | `0.60 am_adam` + `0.40 am_fenrir` |

Dynamic custom blends (`2..6` active Engine A base voices summing to `~1.0`) are also supported via `blendSpec` on `POST /api/generations` and `POST /internal/synthesize`.

### 3. Engine B Fine-Tuning & Baseline Seed

Database seeding (`pnpm db:seed`) creates **59 voices** (54 Kokoro base + 3 Manhwa blends + `vaani_editorial_v1` + `vaani_hindi_warm_v1`), **3 models** (`kokoro-82m-v1.0` `DEPLOYED`, `vaani-acoustic-v1` `DEPLOYED`, `vaani-acoustic-v2-rc` `EVALUATING`), **1 verified dataset** (`vaani-multilingual-consent-v1`), **2 sample projects**, and **2 seeded sandbox accounts** (`creator@vaani.studio` as `USER`, `admin@vaani.studio` as `ADMIN`).

Experiment presets live under `services/training/experiments/configs/`:
- `vaani_acoustic_v1.json` — Editorial English adaptation (`am_adam` -> `vaani_editorial_v1`)
- `vaani_hindi_warm_v1.json` — Warm Hindi narrator adaptation (`hf_alpha` -> `vaani_hindi_warm_v1`)

To build and upload the deterministic `vaani-acoustic-v1` Engine B baseline bundle (`bundle.tar.gz` + A/B WAVs) into private MinIO S3 (`vaani-storage`), or run a standalone training pipeline:

```bash
# Seed & upload pre-built Engine B baseline into MinIO (vaani-storage)
services/training/.venv/bin/python -m vaani_training.seed_baseline \
  --config vaani_acoustic_v1 \
  --seed 42 \
  --upload-s3

# Run a custom Engine B training + A/B evaluation + export pipeline
services/training/.venv/bin/python -m vaani_training.run_pipeline \
  --config vaani_hindi_warm_v1 \
  --run-id manual-hindi-01 \
  --seed 42 \
  --output-json /tmp/vaani_pipeline_summary.json
```

*(If running inference or training without Docker/MinIO, omit `S3_ENDPOINT` or pass `--no-s3` to fall back to local artifact directories.)*

---

## Quick Start & Boot Commands

Prerequisites: **Node.js >= 22**, **pnpm >= 10** (`pnpm@11.4.0`), **Docker Compose**, **Python 3.11+** (existing `.venv`s under `services/inference/.venv` and `services/training/.venv`), and **`ffmpeg`** on `PATH`.

### 1. Environment & Dependencies

```bash
# Copy environment template (configure OAuth keys or DEV_AUTH_BYPASS=true for local sandbox login)
cp .env.example .env

# Install Node workspace dependencies
pnpm install
```

### 2. Boot Infrastructure (PostgreSQL, Redis, MinIO)

```bash
# Start Postgres (:5440), Redis (:6389), MinIO (:9100/:9101), and private bucket initializer
pnpm infra:up

# Verify healthy containers and bucket initialization
docker compose ps
docker compose logs vaani-minio-init
```

### 3. Initialize Database & Build Workspace Packages

```bash
# Generate Prisma client, apply migrations, and seed 59 voices + models + sandbox users
pnpm db:generate
pnpm db:migrate
pnpm db:seed

# Build shared packages & TypeScript apps (@vaani/contracts, @vaani/ui, @vaani/database, @vaani/api, @vaani/worker)
pnpm build
```

*(In non-interactive or CI environments, use `pnpm db:migrate:deploy` instead of `pnpm db:migrate`.)*

### 4. Start Application Services

Run each service in a dedicated terminal (or run the Node apps together with `pnpm dev` alongside the Python inference service):

```bash
# Terminal 1 — Python FastAPI Inference Service (:8100)
cd services/inference && ./start.sh

# Terminal 2 — Express REST API (:4100)
pnpm dev:api

# Terminal 3 — BullMQ Worker (audio-generation concurrency=2, training-run concurrency=1)
pnpm dev:worker

# Terminal 4 — Vite Web Studio UI (:5173, when apps/web is present)
pnpm dev:web
```

Or run all workspace Node `dev` processes in parallel (once `apps/web` is installed):

```bash
pnpm dev
```

Verify API + infrastructure + Kokoro health:

```bash
curl -s http://127.0.0.1:4100/health
curl -s http://127.0.0.1:8100/health
```

---

## Verification & Test Commands

### TypeScript Monorepo Checks

```bash
# Full workspace typecheck, build, and tests
pnpm typecheck
pnpm build
pnpm test

# Per-package test runs
pnpm --filter @vaani/contracts test
pnpm --filter @vaani/database test
pnpm --filter @vaani/ui test
pnpm --filter @vaani/api test
pnpm --filter @vaani/worker test
```

### Python Inference & Training Suites

```bash
# Inference unit & synthesis tests (offline local storage mode, 14 tests)
cd services/inference && .venv/bin/pytest -v

# Training preprocessing, determinism, A/B eval & baseline compatibility tests (12 tests)
cd services/training && .venv/bin/pytest -v
```

*(Live smoke suites `apps/api/test/live_smoke.test.ts` and `apps/worker/test/live_e2e.test.ts` automatically exercise end-to-end MinIO + FastAPI Kokoro synthesis when `:8100` is up, or skip live inference steps cleanly when `:8100` is stopped.)*

---

## Repository Structure

```text
Vaani/
├── apps/
│   ├── api/                  # @vaani/api — Express REST API, OAuth PKCE, RBAC, quota, S3 streaming
│   └── worker/               # @vaani/worker — BullMQ consumers (audio-generation, training-run)
├── docs/
│   ├── architecture.md       # SpeechEngine, Engine A vs B, BullMQ queues, S3 flow, DB ER model
│   ├── model-evaluation.md   # Training/eval recipe, consent gates, baseline metrics, promotion flow
│   └── security.md           # OAuth PKCE, sha256 sessions, RBAC, S3 streaming, quota & voice rights
├── infra/
│   ├── minio/init-bucket.sh  # Private MinIO bucket bootstrap (mc anonymous set none)
│   └── postgres/init.sql     # PostgreSQL pgcrypto initialization
├── packages/
│   ├── contracts/            # @vaani/contracts — Zod schemas, SpeechEngine, internal & API DTOs
│   ├── database/             # @vaani/database — Prisma schema, migrations, client, idempotent seed
│   └── ui/                   # @vaani/ui — Bauhaus Swiss-grid React component & waveform library
├── services/
│   ├── inference/            # FastAPI Kokoro-82M Engine A + Engine B runtime & ffmpeg post-proc
│   └── training/             # vaani_training — Consent gates, PyTorch adaptation, A/B eval, SHA-256 export
├── docker-compose.yml        # Local PostgreSQL (5440), Redis (6389), MinIO (9100/9101)
├── package.json              # Root scripts (dev, build, typecheck, test, db:*, infra:*)
└── pnpm-workspace.yaml       # Workspace packages & pnpm v11 allowBuilds policy
```
