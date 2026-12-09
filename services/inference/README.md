# Vaani Inference Service (`services/inference`)

FastAPI microservice serving **Engine A** (`kokoro-82m-v1.0`) and **Engine B** (`vaani-acoustic-v1` + dynamically registered fine-tuned checkpoints).

## Environment Setup

A dedicated Python 3.14 virtualenv lives at `services/inference/.venv` with `boto3` and `pytest` installed and a read-only `.pth` reference (`aniflow_site.pth`) to `/Users/akshatshukla/Work/manwha/Aniflow/venv/lib/python3.14/site-packages` (so the Aniflow venv remains untouched).

Start the service on port `8100`:

```bash
cd services/inference
./start.sh
```

Run tests offline (without MinIO):

```bash
cd services/inference
.venv/bin/pytest -v
```

## Key Environment Variables

- `INFERENCE_PORT` / `PORT` (default `8100`)
- `INTERNAL_API_KEY` (enforced via `X-Vaani-Internal-Key` on `/internal/*` when non-empty)
- `KOKORO_MODEL_PATH` (default `~/.local/share/kokoro/kokoro-v1.0.onnx`)
- `KOKORO_VOICES_PATH` (default `~/.local/share/kokoro/voices-v1.0.bin`)
- `CHECKPOINT_REGISTRY_DIR` (default `services/inference/checkpoints`)
- `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`, `S3_FORCE_PATH_STYLE` (falls back to `LOCAL_STORAGE_DIR` when `S3_ENDPOINT` is unset)
- `INFERENCE_MAX_CONCURRENCY` (bounded `asyncio.Semaphore` + `ThreadPoolExecutor` concurrency)

## Verified `kokoro-onnx` Language Support

Empirical checks against `kokoro-onnx==0.4.7` (`espeakng_loader`) showed that `"fr"` and `"zh"` raise `RuntimeError: language "..." is not supported by the espeak backend`. Requests are normalized automatically:

- `en`, `en-us` -> `en-us`
- `en-gb` -> `en-gb`
- `es`, `es-es` -> `es` (`es-419` supported)
- `fr`, `fr-fr` -> `fr-fr`
- `hi`, `hi-in` -> `hi`
- `it`, `it-it` -> `it`
- `ja`, `ja-jp` -> `ja`
- `pt`, `pt-br` -> `pt-br` (`pt-pt` -> `pt`)
- `zh`, `zh-cn`, `zh-hans`, `cmn` -> `cmn`

## `pocket-tts` Offline Check

`pocket_tts.TTSModel.load_model()` loads locally, but `get_state_for_audio_prompt("alba")` fails offline (`LocalEntryNotFoundError` for voice prompt weights not in HuggingFace cache). Per architecture requirements, `services/inference` runs strictly on **Engine A (Kokoro-82M)** and **Engine B (Vaani Fine-Tuned Checkpoints)**.
