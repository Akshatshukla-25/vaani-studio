"""Tests for /health, X-Vaani-Internal-Key auth, allowlists, and path-traversal guards."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import AUTH_HEADERS


def test_health_endpoint_open_and_loaded(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["service"] == "vaani-inference"
    assert body["kokoro_loaded"] is True
    assert "kokoro-82m-v1.0" in body["loaded_models"]
    assert "vaani-acoustic-v1" in body["loaded_models"]
    assert body["voices_count"] >= 58
    assert body["models_count"] >= 2
    assert body["s3_configured"] is False


def test_internal_endpoints_require_api_key(client: TestClient) -> None:
    for method, path, payload in (
        ("GET", "/internal/voices", None),
        ("GET", "/internal/models", None),
        ("POST", "/internal/synthesize", {"text": "Hello", "voice_id": "af_heart"}),
        (
            "POST",
            "/internal/models/register",
            {"slug": "test-model", "base_voice": "af_heart"},
        ),
    ):
        missing = client.request(method, path, json=payload)
        assert missing.status_code == 401, f"{method} {path} without key returned {missing.status_code}"

        wrong = client.request(
            method,
            path,
            json=payload,
            headers={"X-Vaani-Internal-Key": "wrong-secret"},
        )
        assert wrong.status_code == 401, f"{method} {path} with wrong key returned {wrong.status_code}"


def test_list_voices_and_models_with_auth(client: TestClient) -> None:
    voices_resp = client.get("/internal/voices", headers=AUTH_HEADERS)
    assert voices_resp.status_code == 200
    voices_data = voices_resp.json()
    slugs = {v["slug"] for v in voices_data["voices"]}
    assert voices_data["total"] >= 58
    assert {"af_heart", "am_adam", "hf_alpha", "ff_siwis", "zf_xiaobei"}.issubset(slugs)
    assert {"am_adam_michael", "am_adam_puck", "am_adam_fenrir"}.issubset(slugs)
    assert "vaani_editorial_v1" in slugs

    models_resp = client.get("/internal/models", headers=AUTH_HEADERS)
    assert models_resp.status_code == 200
    models_data = models_resp.json()
    model_slugs = {m["slug"] for m in models_data["models"]}
    assert {"kokoro-82m-v1.0", "vaani-acoustic-v1"}.issubset(model_slugs)


def test_text_limits_and_speed_validation(client: TestClient) -> None:
    empty_resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "   \n\t  ", "voice_id": "af_heart"},
    )
    assert empty_resp.status_code == 422

    oversized_resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "a" * 5001, "voice_id": "af_heart"},
    )
    assert oversized_resp.status_code == 422

    bad_speed = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "Hello", "voice_id": "af_heart", "speed": 3.5},
    )
    assert bad_speed.status_code == 422

    bad_lang = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "Hello", "voice_id": "af_heart", "language": "klingon"},
    )
    assert bad_lang.status_code == 422


def test_allowlist_and_path_traversal_rejection(client: TestClient) -> None:
    # Raw filesystem path or traversal in model_version
    for bad_model in ("../../etc/passwd", "/Users/akshatshukla/.local/share/kokoro/kokoro-v1.0.onnx", "foo/bar", "bad\\model"):
        resp = client.post(
            "/internal/synthesize",
            headers=AUTH_HEADERS,
            json={"text": "Hello", "voice_id": "af_heart", "model_version": bad_model},
        )
        assert resp.status_code == 422, f"Expected 422 for model_version={bad_model!r}"

    # Valid syntax but unallowlisted model
    unknown_model = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "Hello", "voice_id": "af_heart", "model_version": "unregistered-model-v9"},
    )
    assert unknown_model.status_code == 404

    # Path traversal in voice_id / generation_id / output_prefix
    for payload in (
        {"text": "Hello", "voice_id": "../am_adam"},
        {"text": "Hello", "voice_id": "/tmp/voice.bin"},
        {"text": "Hello", "voice_id": "af_heart", "output_prefix": "../../escape"},
        {"text": "Hello", "voice_id": "af_heart", "generation_id": "../gen"},
    ):
        resp = client.post("/internal/synthesize", headers=AUTH_HEADERS, json=payload)
        assert resp.status_code == 422

    # Unknown valid voice slug
    unknown_voice = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={"text": "Hello", "voice_id": "unknown_voice_xyz"},
    )
    assert unknown_voice.status_code == 404

    # Path traversal / reserved slug in /internal/models/register
    for reg_payload in (
        {"slug": "../evil", "base_voice": "af_heart"},
        {"slug": "kokoro-82m-v1.0", "base_voice": "af_heart"},
        {"slug": "valid-slug", "base_voice": "af_heart", "storage_key": "/etc/passwd"},
        {"slug": "valid-slug", "base_voice": "af_heart", "storage_key": "models/../../secret.tar.gz"},
        {"slug": "valid-slug", "base_voice": "af_heart", "storage_key": "https://evil.test/bundle.tar.gz"},
    ):
        resp = client.post("/internal/models/register", headers=AUTH_HEADERS, json=reg_payload)
        assert resp.status_code == 422
