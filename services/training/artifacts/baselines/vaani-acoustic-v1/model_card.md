# Model Card: Vaani Acoustic v1 (Editorial English)

## Governance & Deployment Status
- **Model Slug:** `vaani-acoustic-v1`
- **Voice Slug:** `vaani_editorial_v1`
- **Version:** `1.0.0`
- **Run ID:** `baseline`
- **Approval Status:** `PENDING` (human admin review required before deployment)
- **Auto-Deployed:** `false`

## Lineage & Provenance
- **Base Model:** `kokoro-82m-v1.0`
- **Base Voice:** `am_adam`
- **Target Language(s):** `en-us, en-gb`
- **Dataset:** `vaani-multilingual-consent-v1@1.0.0` (Consent Verified)
- **Random Seed:** `42`
- **Bundle SHA-256:** `79787d467a29c68ac4b96b91a787d1eac3989997c87052ef3c5646d8166bcb1f`
- **Weights SHA-256:** `0a581da8d3d2aeb8341f0d5f949f67c04cdbe5ccef81048012efb370c1f73e0b`

## Training Summary
- **Epochs Completed:** `45` (Best Epoch: `45`)
- **Final Train Loss:** `0.387651`
- **Final Val Loss:** `0.373741`
- **Best Val Loss:** `0.373741`
- **Split Counts:** `{"train": 4, "val": 1, "test": 1, "total": 6}`

## Objective A/B Evaluation (Engine A vs Engine B)
| Metric | Engine A (`kokoro-82m-v1.0`) | Engine B (`vaani-acoustic-v1`) |
|---|---:|---:|
| Spectral Envelope Distance (dB, lower is better) | 2.8364 | 1.1449 |
| MCD Proxy (dB, lower is better) | 8.2173 | 5.9986 |
| Integrated Loudness (LUFS) | -18.346 | -17.721 |
| RMS Level (dBFS) | -18.199 | -17.413 |
| Estimated SNR (dB) | 35.126 | 34.344 |
| RTF Latency | 0.5838 | 0.6337 |

- **MCD Improvement:** `+27.00%`
- **Spectral Envelope Improvement:** `+59.64%`

## Intended Use & Guardrails
- Intended exclusively for licensed Vaani Studio audio production and evaluation.
- Consent-verified training data only; prohibited for deceptive impersonation or unauthorized cloning.
