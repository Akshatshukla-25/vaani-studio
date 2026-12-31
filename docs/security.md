# Vaani Studio Security Architecture

This document summarizes the implemented security controls across `@vaani/api` (`apps/api/`), `@vaani/worker` (`apps/worker/`), `services/inference/`, `services/training/`, and `infra/minio/`.

---

## 1. Authentication: OWASP OAuth 2.0 + PKCE + State + Non-Linking Email Rule

Implemented in `apps/api/src/routes/auth.ts` and `apps/api/src/lib/oauth.ts` for Google OIDC (`accounts.google.com`) and GitHub OAuth 2.0 (`github.com`).

### Authorization & Callback Flow

1. **PKCE (`S256`), CSRF `state`, and OIDC `nonce`**:
   - On `GET /api/auth/oauth/:provider` (aliases `/api/auth/:provider`), the API generates:
     - `state`: 32 random bytes (`crypto.randomBytes(32).toString("base64url")`)
     - `codeVerifier`: 32 random bytes -> `codeChallenge = base64url(sha256(codeVerifier))` (`code_challenge_method=S256`)
     - `nonce` (Google OIDC): 24 random bytes
     - `returnTo`: sanitized via `sanitizeReturnTo` (must start with a single `/`; rejects `//`, `/\`, `\r`, `\n`, and external URLs, defaulting to `"/studio"`)
   - Stores `{ provider, state, codeVerifier, nonce, returnTo, exp }` (`10` min TTL) in `vaani_oauth_tx`, HMAC-SHA256 signed with `SESSION_SECRET` (`sealOAuthTransaction`) and set as `HttpOnly`, `SameSite=Lax`, `Secure` in production.
2. **Callback Verification**:
   - Clears `vaani_oauth_tx` immediately.
   - Verifies HMAC signature and expiration via `crypto.timingSafeEqual` (`unsealOAuthTransaction`), provider match, and constant-time `state` equality (`timingSafeEqualStrings`).
   - Exchanges authorization code with `code_verifier`. For Google `id_token`, validates `aud === GOOGLE_CLIENT_ID`, `iss` in `https://accounts.google.com` / `accounts.google.com`, `exp`, and constant-time `nonce`.
   - For GitHub, inspects `/user/emails` and requires a `verified` email (`403 EMAIL_NOT_VERIFIED` if missing/unverified for either provider).
3. **OWASP Non-Linking Email Invariant (Account Pre-Hijacking Defense)**:
   - Lookup is keyed strictly by `(provider, providerAccountId)` (`OAuthAccount @@unique([provider, providerAccountId])`).
   - If no matching `OAuthAccount` exists, the API checks `User.email`. **If a `User` row with that email already exists under another provider, login is rejected with HTTP `409 OAUTH_ACCOUNT_LINK_REQUIRED`** — accounts are **never** automatically linked across providers solely by email address.
4. **Zero Provider Token Exposure**:
   - `OAuthAccount.accessToken`, `refreshToken`, and `expiresAt` are explicitly cleared (`null`) on login/registration and are never serialized to clients.

### Development Sandbox Auth Gate (`POST /api/auth/dev-login`)

- Strictly gated on `config.nodeEnv !== "production" && config.devAuthBypass === true` (returns `403 DEV_AUTH_DISABLED` otherwise).
- Allowlists **only** seeded sandbox emails (`creator@vaani.studio` and `admin@vaani.studio` -> `403 DEV_LOGIN_ALLOWLIST_ONLY` otherwise).
- Ignores any client-supplied `role` field (server DB role only) and logs `AuditEvent(AUTH_DEV_LOGIN)`.

---

## 2. Server-Side Hashed Sessions (`sha256(token)`)

Implemented in `apps/api/src/middleware/auth.ts`:

- **Token Storage**: `issueSession` generates 32 random bytes (`base64url`) prefixed `voa_` (OAuth) or `vdb_` (dev sandbox) and stores **only** `sha256(rawToken)` hex in `Session.tokenHash` (`@unique`). Raw session tokens are never persisted in PostgreSQL.
- **Cookie Transport**: Issued in `vaani_sid` with `httpOnly: true`, `sameSite: "lax"`, `secure: config.isProduction`, `path: "/"`, and `7`-day `maxAge` (`sessionTtlMs`).
- **Validation**: `attachSession` hashes incoming `vaani_sid`, fetches `Session` + `User`, and rejects missing, revoked (`revokedAt !== null`), expired (`expiresAt <= now`), or soft-deleted (`user.deletedAt !== null`) accounts.
- **Revocation**: `POST /api/auth/logout` sets `Session.revokedAt = new Date()` server-side and clears the `vaani_sid` cookie.
- **Production Secret Guard**: `loadConfig()` throws on startup if `NODE_ENV === "production"` and `SESSION_SECRET.length < 32`.

---

## 3. RBAC, IDOR Protection & Internal Service Boundary

### API Route Guards (`apps/api/src/app.ts` & `middleware/auth.ts`)

| Route Scope | Middleware / Check | Failure Behavior |
| --- | --- | --- |
| `/health`, `/api/auth/*`, `/api/public/*` | Public (rate-limited on `/api/public/audition`) | `429` on rate-limit breach |
| `/api/me`, `/api/account/*`, `/api/usage`, `/api/models`, `/api/voices`, `/api/projects*`, `/api/casts*`, `/api/generations*` | `requireAuth` | `401 UNAUTHORIZED` |
| `/api/admin/*` | `requireAdmin` | `401 UNAUTHORIZED` (no session) / `403 FORBIDDEN` (`user.role !== "ADMIN"`) |

- **Catalog Visibility**: Non-admin `GET /api/models` enforces `status = "DEPLOYED"`; `includeAll=true` is honored only when `req.auth.user.role === "ADMIN"`.
- **Owner-Scoped Isolation (Anti-IDOR)**: Queries in `projects.ts` and `generations.ts` filter by `{ id, ownerId: auth.user.id }` or `{ id, userId: auth.user.id }`, and cast routes verify `existing.project.ownerId === auth.user.id`, returning `404` on cross-user access attempts (verified across `USER` and `ADMIN` accounts in tests).
- **HTTP Hardening**: Disables `X-Powered-By`, applies `helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } })`, enforces explicit `CORS_ORIGINS` allowlist with `credentials: true`, bounds JSON bodies at `1mb`, and attaches `X-Request-Id` without leaking stack traces in `errorHandler`.

### Python Inference Internal Auth & Path Guards (`services/inference/app/security.py`)

- All `/internal/*` routes (`/internal/voices`, `/internal/models`, `/internal/synthesize`, `/internal/models/register`) require `X-Vaani-Internal-Key` checked via constant-time `hmac.compare_digest` (`401` when missing/invalid).
- `validate_identifier` & `validate_storage_key` reject `..`, `/`, `\`, `\x00`, `:`, and `://` (`422`), preventing callers from passing raw filesystem paths like `~/.local/share/kokoro/...` or `../../etc/passwd`.
- `safe_join_under` resolves paths and verifies `target.is_relative_to(base_resolved)`.
- `safe_extract_tar_gz` skips symlinks/device nodes (`member.isreg()`), rejects traversal archive entries, extracts only `{"config.json", "weights.npz"}`, and verifies `sha256` digests before registering Engine B bundles.

---

## 4. Private MinIO Streaming (Zero Public Buckets or Raw Paths)

- **Private Bucket Policy (`infra/minio/init-bucket.sh`)**: Runs `mc anonymous set none vaani/vaani-storage` on container initialization. MinIO ports (`9100`/`9101`) are never exposed directly to end-user `<audio>` tags.
- **Authenticated Audio Streaming (`GET /api/generations/:id/audio`)**:
  - Verifies session + `userId === auth.user.id` + `status === "COMPLETED"`.
  - Validates `storageKey` via `validateStorageKey` (`apps/api/src/lib/s3.ts`).
  - Streams via `S3ObjectStorage.getObjectRange` + `pipeAudioResponse` with `Accept-Ranges: bytes`, RFC-compliant `206 Partial Content` / `416 Range Not Satisfiable`, `Content-Disposition`, `Cache-Control: private, max-age=300`, and `X-Content-Type-Options: nosniff`.
- **Public Audition Controls (`apps/api/src/routes/public.ts`)**:
  - `SlidingWindowRateLimiter`: default `15` requests per `60_000ms` per client IP (`429 AUDITION_RATE_LIMITED` + `Retry-After` header).
  - Input cap: max `160` characters, `speed` in `[0.5, 2.0]`, and `voiceId` restricted to the 20-slug `PUBLIC_AUDITION_DEMO_VOICES` allowlist.
  - Opaque key: returns `/api/public/audition/aud_<32hex>` backed by an in-memory map capped at `500` entries with `15`-minute TTL (`auditionTtlMs`); `GET /api/public/audition/:key` validates `^aud_[a-f0-9]{32}$` so encoded keys like `generations%2Fsecret.mp3` return `404`.
- **Admin Sample Streaming (`GET /api/admin/training-runs/:id/samples/:filename`)**:
  - Requires `ADMIN` role, validates filename against `^[a-zA-Z0-9._-]+\.wav$` (no `..`), and confirms the basename is present in `TrainingRun.sampleAudioKeys` before streaming from MinIO.

---

## 5. Transactional Quota Reservation & Idempotency

Implemented in `apps/api/src/routes/generations.ts`, `apps/api/src/lib/usage.ts`, and `apps/worker/src/processors/audioGeneration.ts`:

1. **Row-Level Concurrency Lock**: `POST /api/generations`, `POST /api/generations/:id/cancel`, and `DELETE /api/generations/:id` execute inside `prisma.$transaction` after acquiring `SELECT id FROM "User" WHERE id = $userId FOR UPDATE`, serializing simultaneous generation requests per user so parallel calls cannot double-spend remaining quota.
2. **Idempotency Replay & Tamper Guard**:
   - Reads `idempotencyKey` from body or `Idempotency-Key` header (backed by `@unique` DB constraint).
   - If the key already exists: rejects cross-user reuse (`409 IDEMPOTENCY_KEY_CONFLICT`), rejects parameter changes on `text` / `voiceId` / `modelVersionId` / `format` (`409 IDEMPOTENCY_PAYLOAD_MISMATCH`), and replays identical requests with `200` without creating duplicate `UsageLedger` reserves or BullMQ jobs. Handles concurrent `P2002` races identically.
3. **Reserve / Settle / Refund Ledger Accounting**:
   - `getUserUsageBalance` computes `activeReserved = max(0, reserved - settled - refunded)` and `remainingChars = max(0, max(monthlyCharQuota, granted) - settled - activeReserved)`. Insufficient balance returns `402 QUOTA_EXCEEDED`.
   - On creation: inserts `Generation(QUEUED)` + `UsageLedger(RESERVE)`.
   - On Redis enqueue failure, user cancellation, deletion while `QUEUED`/`PROCESSING`, or terminal worker failure: atomically inserts `UsageLedger(REFUND)` (idempotently checked against existing `SETTLE`/`REFUND` entries).
   - On worker completion: atomically sets `Generation(COMPLETED)` + `UsageLedger(SETTLE)` with measured `computeMs`.

---

## 6. Voice Rights & Anti-Impersonation Controls

- **No Arbitrary Voice Cloning**: Vaani does not accept arbitrary user-uploaded reference audio for zero-shot cloning (`pocket-tts` voice-prompt cloning was also explicitly excluded).
- **Allowlisted Voices & Models Only**:
  - `POST /api/generations` requires `voice.isActive === true`, `modelVersion.status === "DEPLOYED"`, matching `ENGINE_B` model for `ENGINE_B` voices, and active non-blend Engine A base voices inside `blendSpec`.
  - FastAPI `/internal/synthesize` independently enforces its allowlists via `AllowlistError` (`404`) and Pydantic `validate_identifier` (`422`).
- **Consent-Verified Engine B Lineage**:
  - `POST /api/admin/training-runs` requires `dataset.consentStatus === "VERIFIED"`.
  - `vaani_training` enforces `consent-record.schema.json` (cryptographic `signatureSha256`, `revocationContact`, `retentionPolicyDays`, and explicit `prohibitedUses` banning `unauthorized_voice_cloning`, `deceptive_impersonation`, and `political_deepfakes`).
  - Trained checkpoints require SHA-256 verification and explicit admin `APPROVED` -> `DEPLOYED` sign-off with immutable `AuditEvent` logging (`TRAINING_RUN_CREATED`, `TRAINING_RUN_COMPLETED`, `TRAINING_RUN_APPROVED`, `TRAINING_RUN_REJECTED`, `MODEL_DEPLOYED`).

---

## 7. Account Export & Deletion (`apps/api/src/routes/account.ts`)

- **Data Portability (`GET /api/account/export`)**: Exports JSON containing `exportedAt`, `user`, `subscription`, `projects`, `generations`, and `usageLedger` scoped strictly to `auth.user.id`.
- **Privacy Deletion (`DELETE /api/account`)**: Executes atomically inside `prisma.$transaction`:
  1. Revokes all active `Session` rows (`revokedAt = deletedAt`).
  2. Deletes all linked `OAuthAccount` records.
  3. Sets `User.deletedAt = deletedAt` and anonymizes PII (`email = "deleted+" + userId + "@deleted.vaani.invalid"`, `name = "Deleted User"`, `imageUrl = null`).
  4. Writes `AuditEvent(ACCOUNT_DELETED)`.
  5. Clears `vaani_sid` cookie. Subsequent requests using prior session cookies or OAuth logins immediately fail (`401` / `403 ACCOUNT_DELETED`).
