import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SEED_VOICES,
  ANIFLOW_BLEND_VOICES,
  ENGINE_B_SEED_VOICES,
  KOKORO_V1_BASE_VOICES,
  SynthesisRequestSchema,
  normalizeInferenceSynthesizeResponse,
  toPythonSynthesizeRequest,
} from "../src/index.js";

test("voice catalog includes all 54 Kokoro voices, 3 Aniflow blends, and 2 Engine B voices", () => {
  assert.equal(KOKORO_V1_BASE_VOICES.length, 54);
  assert.equal(ANIFLOW_BLEND_VOICES.length, 3);
  assert.equal(ENGINE_B_SEED_VOICES.length, 2);
  assert.equal(ALL_SEED_VOICES.length, 59);

  const uniqueSlugs = new Set(ALL_SEED_VOICES.map((v) => v.slug));
  assert.equal(uniqueSlugs.size, 59);
});

test("SynthesisRequestSchema validates limits and defaults", () => {
  const parsed = SynthesisRequestSchema.parse({
    text: "The shadow monarch rises.",
    voiceId: "am_adam_michael",
  });
  assert.equal(parsed.language, "en-us");
  assert.equal(parsed.speed, 1.0);
  assert.equal(parsed.format, "mp3");

  assert.throws(() =>
    SynthesisRequestSchema.parse({
      text: "x".repeat(5001),
      voiceId: "am_adam",
    }),
  );
});

test("inference normalization supports snake_case Python payloads", () => {
  const payload = toPythonSynthesizeRequest({
    text: "Hello Vaani",
    voiceId: "am_adam",
    modelVersion: "kokoro-82m-v1.0",
    language: "en-us",
    speed: 1.0,
    format: "mp3",
  });
  assert.equal(payload.voice_id, "am_adam");
  assert.equal(payload.model_version, "kokoro-82m-v1.0");

  const normalized = normalizeInferenceSynthesizeResponse({
    storage_key: "generations/test/audio.mp3",
    content_type: "audio/mpeg",
    duration_ms: 1420,
    waveform_peaks: [0.1, 0.5, 0.9],
    model_version: "kokoro-82m-v1.0",
    processing_ms: 210,
  });
  assert.equal(normalized.storageKey, "generations/test/audio.mp3");
  assert.equal(normalized.contentType, "audio/mpeg");
  assert.equal(normalized.durationMs, 1420);
  assert.deepEqual(normalized.waveformPeaks, [0.1, 0.5, 0.9]);
});
