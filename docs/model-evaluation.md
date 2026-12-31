# Engine B Model Evaluation & Governance

Vaani Studio ships a reproducible Engine B adaptation, preprocessing, blinded A/B evaluation, artifact packaging, and human-gated promotion pipeline in `services/training/` (`vaani_training`). No trained checkpoint is ever auto-deployed to production synthesis.

---

## 1. Training & Evaluation Pipeline (`vaani_training`)

The unified CLI entrypoint is `python -m vaani_training.run_pipeline` (`services/training/vaani_training/run_pipeline.py`), invoked both standalone and by the BullMQ `training-run` worker (`apps/worker/src/processors/trainingRun.ts`).

```mermaid
flowchart TD
  Cfg["Experiment Config\n(vaani_acoustic_v1.json / vaani_hindi_warm_v1.json)"] --> Consent["Consent Verification Gate\n(consent-record.schema.json + VERIFIED)"]
  Consent --> AudioQC["Audio Quality Gate\n(validate_audio.py)"]
  AudioQC --> Norm["Transcript Normalization\n(normalize_transcripts.py)"]
  Norm --> Split["Deterministic Stratified Splits\n(build_splits.py: sha256(seed:clipId))"]
  Split --> Train["PyTorch Manifold + EQ Adaptation\n(train.py: EngineBAdaptationModule)"]
  Train --> Eval["Blinded A/B Evaluation\n(evaluate.py: Engine A vs Engine B)"]
  Eval --> Export["Deterministic Packaging + SHA-256\n(export_model.py: bundle.tar.gz + model_card.md)"]
  Export --> Reg["Private S3 / Local Artifact Upload\n(register_model.py -> approvalStatus: PENDING)"]
```

### Stage 1: Reference Corpus Bootstrap (`vaani_training/datasets/bootstrap.py`)

When `services/training/datasets/manifest.json` is initialized (or regenerated via `bootstrap_dataset`), it validates the consent record and synthesizes 12 deterministic 24 kHz `PCM_16` WAV clips (total `60.3948s`) from Apache-2.0 Kokoro-82M weights:
- **Editorial English (`vaani_editorial_v1`, 6 clips `en_01..en_06`)**: `0.72 am_adam + 0.28 bm_george` blend, editorial low-mid presence EQ curve (`EDITORIAL_EN_EQ_DB`), `speed=0.97`, mastered to `-18.0` LUFS.
- **Warm Hindi (`vaani_hindi_warm_v1`, 6 clips `hi_01..hi_06`)**: `0.72 hf_alpha + 0.28 hf_beta` blend, warm chest resonance EQ curve (`WARM_HI_EQ_DB`), `speed=0.95`, mastered to `-18.0` LUFS.
- Each clip records its `sha256` digest, `sampleRate` (`24000`), and `durationSec` in `datasets/manifest.json`.

### Stage 2: Audio Quality & Transcript Preprocessing

1. **Audio Validation (`vaani_training/preprocessing/validate_audio.py`)**:
   Every clip in the manifest must pass `AudioValidationThresholds`:
   - `expected_sample_rate == 24000` Hz (and `>= 16000` Hz minimum)
   - `clipped_ratio <= 0.001` and `peak_abs < 0.999`
   - `snr_db >= 15.0` dB (85th-percentile speech frame vs. 10th-percentile noise floor)
   - `silence_ratio <= 0.65` and `active_duration_sec >= 0.35` s
   - `duration_sec` in `[0.4, 30.0]` s
2. **Transcript Normalization (`vaani_training/preprocessing/normalize_transcripts.py`)**:
   - Applies Unicode `NFC`, strips control characters (`\x00-\x08`, `\x0b`, `\x0c`, `\x0e-\x1f`, `\x7f`, `\ufeff`), standardizes typographic quotes/dashes, expands English abbreviations (`Dr.`, `Mr.`, `Mrs.`, `Ms.`, `vs.`, `etc.`), normalizes Hindi ASCII pipe `|` to Devanagari danda `।`, and collapses excess whitespace.
3. **Deterministic Stratified Splits (`vaani_training/preprocessing/build_splits.py`)**:
   - Groups clips by `("language", "speakerId")` and sorts by `sha256(f"{seed}:{clipId}")` before partitioning.
   - Experiment presets (`vaani_acoustic_v1.json`, `vaani_hindi_warm_v1.json`) use `trainRatio=0.66`, `valRatio=0.17`, `testRatio=0.17`, producing `{"train": 4, "val": 1, "test": 1, "total": 6}` per target speaker.

### Stage 3: Optimization (`vaani_training/train.py`)

`EngineBAdaptationModule` optimizes four parameter groups with `torch.optim.AdamW` across `epochs` (`45` in shipped presets) using deterministic seeds (`random`, `numpy`, `torch.manual_seed`):
- **`anchor_logits`**: Softmax mixture over up to 5 same-language/gender Kokoro speaker anchors (`anchorLr: 0.12`, initialized at `2.5` on `baseVoice`).
- **`delta_style`**: 256-dim residual embedding shift (`styleLr: 0.035` in configs; L2-norm clamped to `0.35`).
- **`eq_gains_db`**: 16-band parametric EQ at `DEFAULT_EQ_FREQS_HZ` (`80 Hz` to `11,500 Hz`, clamped to `[-6.0, +6.0]` dB, `eqLr: 0.09`).
- **`speed_delta` & `output_gain_db`**: Prosody pacing (`[0.85, 1.15]` multiplier) and gain (`[-6.0, 6.0]` dB, `prosodyLr: 0.02`).

The training objective combines:
- Spectral envelope MSE (`0.55`) and mean-centered spectral shape MSE (`0.90`) over the 16 EQ bands
- Active-speech 13-dim MFCC MSE (`0.75`)
- Integrated ITU-R BS.1770-4 LUFS MSE (`0.25`)
- Active duration ratio MSE (`2.0`)
- Style L2 regularization (`styleRegWeight * 4.0`) and EQ smoothness penalty (`eqSmoothnessWeight`)

The checkpoint retains the `best_state` achieving the lowest validation loss (`bestValLoss`) and serializes `weights.npz` (float32, `allow_pickle=False`) and `config.json` (`format_version: "vaani-engine-b-v1"`).

### Stage 4: Objective A/B Evaluation (`vaani_training/evaluate.py` & `audio_features.py`)

For every held-out clip (`val + test`) and every configured evaluation prompt, `run_evaluation` synthesizes audio with both **base Engine A (`kokoro-82m-v1.0` with `baseVoice`)** and the **trained Engine B checkpoint (`style_vector` + `apply_acoustic_eq`)** and computes:

| Metric | Implementation (`audio_features.py`) | Meaning |
| --- | --- | --- |
| `spectralDistance` | `compute_eq_band_profile_db` RMS diff (dB) | 16-band (1/3-octave log10 smoothed) active STFT envelope distance vs. reference audio (lower is better) |
| `mcdProxy` | `compute_spectral_distance_and_mcd` | Active-speech (`-30 dB` threshold) 13-dim MFCC DTW alignment distance scaled by `(10 * sqrt(2) / ln(10)) / sqrt(13)` (lower is better) |
| `loudnessLufs` | `estimate_lufs` | ITU-R BS.1770-4 two-stage K-weighted gated loudness (LUFS) |
| `rmsDb` | `compute_rms_db` | Waveform RMS level (dBFS) |
| `snrDb` | `estimate_snr_db` | 85th-percentile speech frame level minus 10th-percentile floor (dB) |
| `rtfLatency` | `elapsed / duration_sec` | Wall-clock synthesis time divided by generated audio duration (CPU) |

It also writes paired 24 kHz `PCM_16` listening files (`<promptId>_engine_a.wav` and `<promptId>_engine_b.wav`) under `samples/` and computes `centroidSpectralDistance` relative to the held-out reference centroid.

### Stage 5: Deterministic Export & Registry Upload (`export_model.py` & `register_model.py`)

- `package_bundle_tar_gz` packages `config.json` and `weights.npz` into a reproducible `bundle.tar.gz` (`mtime=0`, normalized tar uid/gid).
- `sha256_file` records `bundleSha256` (`bundle.tar.gz`) and `weightsSha256` (`weights.npz`).
- `build_model_card_markdown` generates `model_card.md` and `eval_report.json`.
- `register_training_artifacts` uploads `bundle.tar.gz`, `config.json`, `weights.npz`, `checkpoint.json`, `model_card.md`, `eval_report.json`, and `samples/*.wav` to MinIO (`models/engine-b/<model_slug>/<run_id>/...`, or local fallback if `--no-s3` / unset `S3_ENDPOINT`), emitting JSON matching `TrainingPipelineOutputSchema` with `approvalStatus: "PENDING"` and `autoDeployed: false`.

---

## 2. Dataset Consent & Licensing Verification Gates

Training enforces consent verification at **both** the API control plane and the Python training pipeline:

1. **JSON Schema & Consent Gate (`services/training/datasets/consent-records/consent-record.schema.json`)**:
   - `bootstrap.validate_consent_record()` validates every consent JSON against Draft 2020-12 JSON Schema (`additionalProperties: false`) requiring `schemaVersion: "1.0.0"`, `datasetId`, `datasetVersion`, `speakerId`, `speakerName`, `consentStatus`, `consentVersion`, `signedAt`, `jurisdiction`, `license`, `languages`, `permittedUses`, `prohibitedUses`, `verificationMethod`, `signatureSha256` (`^[a-f0-9]{64}$`), `retentionPolicyDays`, and `revocationContact`.
   - `permittedUses` is restricted to `acoustic_adaptation`, `fine_tuning`, `evaluation`, `benchmarking`, `non_commercial_research`, `licensed_studio_synthesis`.
   - `load_manifest()` and `bootstrap_dataset()` raise `ValueError` immediately if `consentStatus != "VERIFIED"` (verified by `test_non_verified_consent_is_rejected` with `REVOKED`).
2. **Shipped Consent Record (`services/training/datasets/consent-records/vaani-multilingual-consent-v1.json`)**:
   - `datasetId`: `vaani-multilingual-consent-v1` (`1.0.0`), `consentStatus`: `VERIFIED`, `license`: `Apache-2.0` (seeded in PostgreSQL `Dataset` as `CC-BY-4.0-Consent-Verified`), `retentionPolicyDays`: `1095`, `revocationContact`: `trust@vaani.studio`, `prohibitedUses`: `["unauthorized_voice_cloning", "deceptive_impersonation", "political_deepfakes", "third_party_resale_without_consent"]`.
3. **API Pre-Dispatch Gate (`apps/api/src/routes/admin.ts`)**:
   - `POST /api/admin/training-runs` queries `prisma.dataset` and rejects any dataset whose `consentStatus !== "VERIFIED"` with HTTP `400 DATASET_CONSENT_REQUIRED` before creating a `TrainingRun` or enqueuing to `training-run`.

---

## 3. Observed Baseline Evaluation Metrics (`vaani-acoustic-v1`)

The metrics below are recorded directly from the shipped baseline artifacts in:
- `services/training/artifacts/baselines/vaani-acoustic-v1/eval_report.json`
- `services/training/artifacts/baselines/vaani-acoustic-v1/baseline_summary.json`
- `services/training/artifacts/baselines/vaani-acoustic-v1/model_card.md`

### Run Metadata & Training Convergence (`seed = 42`)

| Field | Value |
| --- | --- |
| `targetSlug` / `voiceSlug` | `vaani-acoustic-v1` / `vaani_editorial_v1` (`v1.0.0`) |
| `baseModel` / `baseVoice` | `kokoro-82m-v1.0` / `am_adam` |
| `dataset` | `vaani-multilingual-consent-v1@1.0.0` (`split_counts`: `train: 4, val: 1, test: 1, total: 6`) |
| `epochsCompleted` / `bestEpoch` | `45` / `45` |
| `finalTrainLoss` / `finalValLoss` | `0.387651` / `0.373741` |
| `heldoutClipCount` / `promptCount` | `2` / `3` |
| `bundleSha256` | `79787d467a29c68ac4b96b91a787d1eac3989997c87052ef3c5646d8166bcb1f` |
| `weightsSha256` | `0a581da8d3d2aeb8341f0d5f949f67c04cdbe5ccef81048012efb370c1f73e0b` |
| `exportedAt` | `2026-12-25T16:16:46.218213+00:00` |

### Aggregate Held-Out A/B Comparison (`Engine A` vs. `Engine B`)

| Metric | Engine A (`kokoro-82m-v1.0`, `am_adam`) | Engine B (`vaani-acoustic-v1`, `vaani_editorial_v1`) | Delta / Improvement |
| --- | ---: | ---: | ---: |
| **Spectral Envelope Distance (dB)** | `2.8364` | `1.1449` | **`+59.64%`** (`-1.6915` dB) |
| **MCD Proxy (dB)** | `8.2173` | `5.9986` | **`+27.00%`** (`-2.2187` dB) |
| **Integrated Loudness (LUFS)** | `-18.346` | `-17.721` | `+0.625` LUFS |
| **RMS Level (dBFS)** | `-18.199` | `-17.413` | `+0.786` dB |
| **Estimated SNR (dB)** | `35.126` | `34.344` | `-0.782` dB |
| **CPU RTF Latency** | `0.5838` | `0.6337` | `+0.0499` RTF |

### Per-Prompt Evaluation Pair Metrics (`eval_report.json`)

| Prompt ID | Lang | Engine | Duration (s) | Loudness (LUFS) | RMS (dBFS) | SNR (dB) | RTF | Centroid Spectral Dist (dB) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `eval_en_01` | `en-us` | Engine A | `4.3307` | `-18.361` | `-18.345` | `47.651` | `0.6074` | `2.8562` |
| `eval_en_01` | `en-us` | Engine B | `4.4587` | `-15.45` | `-15.243` | `43.333` | `0.61` | `3.4216` |
| `eval_en_02` | `en-us` | Engine A | `5.0987` | `-18.192` | `-18.159` | `49.466` | `0.6088` | `2.9798` |
| `eval_en_02` | `en-us` | Engine B | `5.184` | `-15.361` | `-15.185` | `46.856` | `0.6375` | `3.6411` |
| `eval_en_gb_01` | `en-gb` | Engine A | `4.1173` | `-18.47` | `-18.297` | `27.439` | `0.864` | `2.1749` |
| `eval_en_gb_01` | `en-gb` | Engine B | `4.0747` | `-15.72` | `-15.424` | `25.786` | `0.5804` | `2.2392` |

*(Note: `packages/database/src/seed.ts` also seeds illustrative historical metrics on initial DB rows and `vaani-acoustic-v2-rc` in `EVALUATING` state, while `services/inference/checkpoints/vaani-acoustic-v1/` contains a local pre-seeded runtime checkpoint (`weights_sha256: 20293be2...`). Running `vaani_training.seed_baseline --config vaani_acoustic_v1 --seed 42 --upload-s3` publishes the deterministic baseline bundle above to MinIO.)*

---

## 4. Admin Promotion Workflow (`PENDING -> APPROVED -> DEPLOYED`)

Candidate Engine B models follow a strict two-stage human promotion gate implemented across `apps/worker/src/processors/trainingRun.ts`, `apps/api/src/routes/admin.ts`, and `services/inference/app/engine_b.py`:

```mermaid
stateDiagram-v2
  [*] --> QUEUED: POST /api/admin/training-runs (consentStatus=VERIFIED)
  QUEUED --> RUNNING: BullMQ training-run worker
  RUNNING --> COMPLETED_PENDING: run_pipeline completes (approvalStatus=PENDING, ModelVersion=EVALUATING)
  RUNNING --> FAILED: Pipeline error (AuditEvent TRAINING_RUN_FAILED)
  COMPLETED_PENDING --> REJECTED: POST /api/admin/training-runs/:id/approve (REJECTED -> ARCHIVED)
  COMPLETED_PENDING --> APPROVED: POST /api/admin/training-runs/:id/approve (APPROVED -> Voice inactive)
  APPROVED --> DEPLOYED: POST /api/admin/models/:id/deploy (SHA-256 + /internal/models/register -> Voice active)
```

### Step-by-Step Governance Controls

1. **Create Training Run (`POST /api/admin/training-runs`)**:
   - Requires `ADMIN` role (`401`/`403` otherwise), validates `config.targetSlug` against `^[a-z0-9][a-z0-9._-]{1,63}$`, blocks overwriting `"kokoro-82m-v1.0"` (`400 RESERVED_MODEL_SLUG`), and enforces `dataset.consentStatus === "VERIFIED"`.
   - Inserts `TrainingRun` with `status: "QUEUED"`, `approvalStatus: "PENDING"`, logs `AuditEvent(TRAINING_RUN_CREATED)`, and dispatches to Redis `training-run`.
2. **Worker Completion & Evaluation Staging (`trainingRun.ts`)**:
   - Spawns `vaani_training.run_pipeline`, validates output against `TrainingPipelineOutputSchema`, updates `TrainingRun` (`status: "COMPLETED"`, `approvalStatus: "PENDING"`, `outputStorageKey`, `checksumSha256`, `sampleAudioKeys`, `metrics`), creates/updates `ModelVersion` in status **`EVALUATING`**, and logs `AuditEvent(TRAINING_RUN_COMPLETED)`.
   - Non-admin `GET /api/models` excludes `EVALUATING` and `APPROVED` models (`where.status = "DEPLOYED"`), and `POST /api/generations` rejects non-deployed models (`400 MODEL_NOT_DEPLOYED`).
3. **Human Blind A/B Review (`GET /api/admin/training-runs/:id/samples/:filename`)**:
   - Admin listens to paired Engine A and Engine B `.wav` renders streamed from private MinIO (`run.sampleAudioKeys`) alongside `metrics.lossHistory` and `metrics.baselineComparison`.
4. **Admin Approval (`POST /api/admin/training-runs/:id/approve`)**:
   - Rejects runs not yet `COMPLETED` (unless `REJECTED`, or `EVALUATING` with populated `outputStorageKey` and `checksumSha256`).
   - On `decision: "APPROVED"`, sets `TrainingRun.approvalStatus = "APPROVED"`, transitions `ModelVersion.status` to **`APPROVED`**, upserts the target `Voice` with **`isActive: false`** (still unavailable to creators until explicit deploy), and writes `AuditEvent(TRAINING_RUN_APPROVED)`.
   - On `decision: "REJECTED"`, transitions candidate `ModelVersion` rows (`DRAFT`/`EVALUATING`/`APPROVED`) to `ARCHIVED` and writes `AuditEvent(TRAINING_RUN_REJECTED)`.
5. **Admin Production Deploy (`POST /api/admin/models/:id/deploy`)**:
   - Enforces `model.status` is `APPROVED` (or idempotent `DEPLOYED`), linked `trainingRun.approvalStatus === "APPROVED"`, and presence of `storageKey` + 64-hex `checksumSha256`.
   - Calls FastAPI `POST /internal/models/register`, which downloads `bundle.tar.gz` from MinIO, verifies `sha256` matches `checksumSha256`, extracts only `config.json` and `weights.npz` safely, and registers the model in `EngineBRegistry` without restarting the service.
   - Atomically marks `ModelVersion.status = "DEPLOYED"`, activates `Voice.isActive = true`, and logs `AuditEvent(MODEL_DEPLOYED)`.
