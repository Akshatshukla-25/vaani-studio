"""Reproducible PyTorch optimization over Kokoro 256-dim style manifold and studio EQ."""

from __future__ import annotations

import argparse
import copy
import json
import math
import random
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch
import torch.nn as nn
from scipy.fft import dct

from vaani_training.audio_features import (
    compute_eq_band_profile_db,
    compute_log_mel_spectrogram,
    estimate_lufs,
    measure_silence_ratio,
)
from vaani_training.checkpoint import EngineBCheckpoint, save_checkpoint_bundle
from vaani_training.config import (
    DATASETS_DIR,
    DEFAULT_EQ_FREQS_HZ,
    RUNS_DIR,
    SAMPLE_RATE,
    STYLE_DIM,
    STYLE_SLOTS,
    load_experiment_config,
)
from vaani_training.datasets.bootstrap import load_manifest
from vaani_training.kokoro_adapter import (
    get_kokoro_instance,
    resolve_base_style_tensor,
    synthesize_kokoro,
)
from vaani_training.preprocessing.build_splits import build_splits
from vaani_training.preprocessing.normalize_transcripts import normalize_manifest_transcripts
from vaani_training.preprocessing.validate_audio import validate_manifest_audio


@dataclass
class ClipTargets:
    """Extracted reference and base-voice acoustic targets for training/validation."""

    clip_ids: list[str]
    ref_envs_db: torch.Tensor       # (N, 16)
    base_envs_db: torch.Tensor      # (N, 16)
    ref_mfcc: torch.Tensor          # (N, 13)
    base_mfcc: torch.Tensor         # (N, 13)
    ref_lufs: torch.Tensor          # (N,)
    base_lufs: torch.Tensor         # (N,)
    ref_durations: torch.Tensor     # (N,)
    base_durations: torch.Tensor    # (N,)


class EngineBAdaptationModule(nn.Module):
    """On-manifold Kokoro style basis + residual 256-dim delta + 16-band EQ + prosody model."""

    def __init__(
        self,
        anchor_env_shifts: torch.Tensor,   # (K, 16)
        anchor_mfcc_shifts: torch.Tensor,  # (K, 13)
        style_to_spec: torch.Tensor,       # (256, 16)
        style_to_mfcc: torch.Tensor,       # (256, 13)
    ) -> None:
        super().__init__()
        k = anchor_env_shifts.shape[0]
        self.register_buffer("anchor_env_shifts", anchor_env_shifts)
        self.register_buffer("anchor_mfcc_shifts", anchor_mfcc_shifts)
        self.register_buffer("style_to_spec", style_to_spec)
        self.register_buffer("style_to_mfcc", style_to_mfcc)

        # Anchor logits initialized strongly on base_voice (index 0)
        init_logits = torch.zeros(k, dtype=torch.float32)
        init_logits[0] = 2.5
        self.anchor_logits = nn.Parameter(init_logits)
        self.delta_style = nn.Parameter(torch.zeros(STYLE_DIM, dtype=torch.float32))
        self.eq_gains_db = nn.Parameter(torch.zeros(len(DEFAULT_EQ_FREQS_HZ), dtype=torch.float32))
        self.speed_delta = nn.Parameter(torch.tensor(0.0, dtype=torch.float32))
        self.output_gain_db = nn.Parameter(torch.tensor(0.0, dtype=torch.float32))

    def anchor_weights(self) -> torch.Tensor:
        return torch.softmax(self.anchor_logits, dim=0)

    def forward(
        self,
        base_envs_db: torch.Tensor,
        base_mfcc: torch.Tensor,
        base_lufs: torch.Tensor,
        base_durations: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        w = self.anchor_weights()
        clamped_eq = torch.clamp(self.eq_gains_db, -6.0, 6.0)

        basis_env_shift = torch.matmul(w, self.anchor_env_shifts)      # (16,)
        basis_mfcc_shift = torch.matmul(w, self.anchor_mfcc_shifts)    # (13,)
        res_env_shift = torch.matmul(self.delta_style, self.style_to_spec)
        res_mfcc_shift = torch.matmul(self.delta_style, self.style_to_mfcc)

        pred_envs = (
            base_envs_db
            + basis_env_shift.unsqueeze(0)
            + res_env_shift.unsqueeze(0)
            + clamped_eq.unsqueeze(0)
            + self.output_gain_db
        )
        pred_mfcc = base_mfcc + basis_mfcc_shift.unsqueeze(0) + res_mfcc_shift.unsqueeze(0)
        pred_lufs = base_lufs + torch.mean(clamped_eq) + self.output_gain_db
        speed_mult = torch.clamp(1.0 + self.speed_delta, 0.85, 1.15)
        pred_durations = base_durations / speed_mult
        return pred_envs, pred_mfcc, pred_lufs, pred_durations, clamped_eq


def _set_deterministic_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def _mean_active_mfcc(audio: np.ndarray, sample_rate: int, n_mfcc: int = 13) -> np.ndarray:
    log_mel = compute_log_mel_spectrogram(audio, sample_rate)
    frame_lvl = np.mean(log_mel, axis=1)
    thresh = float(np.max(frame_lvl)) - 30.0
    active = log_mel[frame_lvl >= thresh]
    if active.shape[0] < 4:
        active = log_mel
    ln_mel = active * (math.log(10.0) / 10.0)
    cep = dct(ln_mel, type=2, axis=1, norm="ortho")[:, 1 : n_mfcc + 1]
    return np.mean(cep, axis=0).astype(np.float32)


def _select_language_anchors(kokoro: Any, language: str, base_voice: str) -> list[str]:
    lang_norm = language.strip().lower()
    gender_prefix = base_voice[:2]  # e.g., am_, hf_
    lang_family = base_voice[:1]    # e.g., a/b for English, h for Hindi
    all_voices = sorted(kokoro.get_voices())

    same_gender = [v for v in all_voices if v.startswith(gender_prefix) and v != base_voice]
    if lang_norm.startswith("en"):
        cross_accent = [
            v
            for v in all_voices
            if v != base_voice
            and v not in same_gender
            and v[0] in ("a", "b")
            and v[1] == base_voice[1]
        ]
        pool = same_gender + cross_accent
    else:
        same_family = [
            v for v in all_voices if v != base_voice and v not in same_gender and v.startswith(lang_family)
        ]
        pool = same_gender + same_family

    return [base_voice, *pool[:4]]


def _build_anchor_acoustic_basis(
    kokoro: Any,
    base_voice: str,
    language: str,
    probe_text: str,
) -> tuple[list[str], np.ndarray, torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Compute Kokoro anchor style tensors and empirical spectral/MFCC acoustic maps."""
    anchors = _select_language_anchors(kokoro, language, base_voice)
    anchor_tensors = [resolve_base_style_tensor(kokoro, vid) for vid in anchors]
    anchor_vecs = [t.mean(axis=(0, 1)) for t in anchor_tensors]

    base_audio, sr = synthesize_kokoro(probe_text, base_voice, lang=language, speed=1.0)
    base_env = compute_eq_band_profile_db(base_audio, sr)
    base_mfcc = _mean_active_mfcc(base_audio, sr)

    env_shifts = [np.zeros_like(base_env, dtype=np.float32)]
    mfcc_shifts = [np.zeros_like(base_mfcc, dtype=np.float32)]
    style_diffs: list[np.ndarray] = []
    env_diffs: list[np.ndarray] = []
    mfcc_diffs: list[np.ndarray] = []

    for vid, s_vec in zip(anchors[1:], anchor_vecs[1:]):
        a_audio, _ = synthesize_kokoro(probe_text, vid, lang=language, speed=1.0)
        e_diff = (compute_eq_band_profile_db(a_audio, sr) - base_env).astype(np.float32)
        m_diff = (_mean_active_mfcc(a_audio, sr) - base_mfcc).astype(np.float32)
        env_shifts.append(e_diff)
        mfcc_shifts.append(m_diff)
        style_diffs.append((s_vec - anchor_vecs[0]).astype(np.float32))
        env_diffs.append(e_diff)
        mfcc_diffs.append(m_diff)

    if style_diffs:
        X = np.stack(style_diffs, axis=0)
        reg = 5e-2 * np.eye(X.shape[0], dtype=np.float64)
        gram_inv = np.linalg.inv(X @ X.T + reg)
        w_spec = np.clip(X.T @ gram_inv @ np.stack(env_diffs, axis=0), -0.8, 0.8).astype(np.float32)
        w_mfcc = np.clip(X.T @ gram_inv @ np.stack(mfcc_diffs, axis=0), -0.5, 0.5).astype(np.float32)
    else:
        w_spec = np.zeros((STYLE_DIM, len(DEFAULT_EQ_FREQS_HZ)), dtype=np.float32)
        w_mfcc = np.zeros((STYLE_DIM, 13), dtype=np.float32)

    return (
        anchors,
        np.stack(anchor_tensors, axis=0).astype(np.float32),  # (K, 510, 1, 256)
        torch.tensor(np.stack(env_shifts, axis=0), dtype=torch.float32),
        torch.tensor(np.stack(mfcc_shifts, axis=0), dtype=torch.float32),
        torch.from_numpy(w_spec),
        torch.from_numpy(w_mfcc),
    )


def _extract_clip_targets(
    items: list[dict[str, Any]],
    datasets_root: Path,
    base_voice: str,
) -> ClipTargets:
    clip_ids: list[str] = []
    ref_envs: list[np.ndarray] = []
    base_envs: list[np.ndarray] = []
    ref_mfccs: list[np.ndarray] = []
    base_mfccs: list[np.ndarray] = []
    ref_lufs_list: list[float] = []
    base_lufs_list: list[float] = []
    ref_durs: list[float] = []
    base_durs: list[float] = []

    for item in items:
        wav_path = (datasets_root / item["audioPath"]).resolve()
        ref_audio, sr = sf.read(str(wav_path), dtype="float32")
        if ref_audio.ndim > 1:
            ref_audio = np.mean(ref_audio, axis=1, dtype=np.float32)

        lang = item.get("language", "en-us")
        base_audio, base_sr = synthesize_kokoro(
            text=item["transcript"],
            voice=base_voice,
            lang=lang,
            speed=1.0,
        )

        clip_ids.append(item["clipId"])
        ref_envs.append(compute_eq_band_profile_db(ref_audio, sr))
        base_envs.append(compute_eq_band_profile_db(base_audio, base_sr))
        ref_mfccs.append(_mean_active_mfcc(ref_audio, sr))
        base_mfccs.append(_mean_active_mfcc(base_audio, base_sr))
        ref_lufs_list.append(estimate_lufs(ref_audio, sr))
        base_lufs_list.append(estimate_lufs(base_audio, base_sr))

        _, ref_active = measure_silence_ratio(ref_audio, sr)
        _, base_active = measure_silence_ratio(base_audio, base_sr)
        ref_durs.append(max(0.1, ref_active))
        base_durs.append(max(0.1, base_active))

    return ClipTargets(
        clip_ids=clip_ids,
        ref_envs_db=torch.tensor(np.stack(ref_envs), dtype=torch.float32),
        base_envs_db=torch.tensor(np.stack(base_envs), dtype=torch.float32),
        ref_mfcc=torch.tensor(np.stack(ref_mfccs), dtype=torch.float32),
        base_mfcc=torch.tensor(np.stack(base_mfccs), dtype=torch.float32),
        ref_lufs=torch.tensor(ref_lufs_list, dtype=torch.float32),
        base_lufs=torch.tensor(base_lufs_list, dtype=torch.float32),
        ref_durations=torch.tensor(ref_durs, dtype=torch.float32),
        base_durations=torch.tensor(base_durs, dtype=torch.float32),
    )


def _compute_loss(
    model: EngineBAdaptationModule,
    targets: ClipTargets,
    style_reg_weight: float,
    eq_smooth_weight: float,
) -> torch.Tensor:
    pred_envs, pred_mfcc, pred_lufs, pred_durs, clamped_eq = model(
        targets.base_envs_db,
        targets.base_mfcc,
        targets.base_lufs,
        targets.base_durations,
    )
    env_mse = torch.mean((pred_envs - targets.ref_envs_db) ** 2)
    pred_shape = pred_envs - torch.mean(pred_envs, dim=1, keepdim=True)
    ref_shape = targets.ref_envs_db - torch.mean(targets.ref_envs_db, dim=1, keepdim=True)
    shape_mse = torch.mean((pred_shape - ref_shape) ** 2)

    mfcc_mse = torch.mean((pred_mfcc - targets.ref_mfcc) ** 2)
    lufs_mse = torch.mean((pred_lufs - targets.ref_lufs) ** 2)
    dur_mse = torch.mean(((pred_durs - targets.ref_durations) / targets.ref_durations) ** 2)

    style_reg = (style_reg_weight * 4.0) * torch.sum(model.delta_style ** 2)
    eq_diff = clamped_eq[1:] - clamped_eq[:-1]
    eq_smooth = eq_smooth_weight * torch.mean(eq_diff ** 2) + 0.005 * torch.mean(clamped_eq ** 2)
    return (
        0.55 * env_mse
        + 0.90 * shape_mse
        + 0.75 * mfcc_mse
        + 0.25 * lufs_mse
        + 2.0 * dur_mse
        + style_reg
        + eq_smooth
    )


def _summarize_acoustic_eq(eq_gains_db: np.ndarray, target_lufs: float) -> dict[str, float]:
    """Summarize 16-band EQ gains into @vaani/contracts AcousticEqProfileSchema fields."""
    low_shelf = float(np.mean(eq_gains_db[:4]))
    presence = float(np.mean(eq_gains_db[6:11]))
    high_shelf = float(np.mean(eq_gains_db[11:]))
    warmth_tilt = float(np.clip((low_shelf - high_shelf) / 12.0, -1.0, 1.0))
    return {
        "lowShelfDb": round(float(np.clip(low_shelf, -12.0, 12.0)), 4),
        "presenceDb": round(float(np.clip(presence, -12.0, 12.0)), 4),
        "highShelfDb": round(float(np.clip(high_shelf, -12.0, 12.0)), 4),
        "warmthTilt": round(warmth_tilt, 4),
        "targetLufs": round(float(np.clip(target_lufs, -30.0, -6.0)), 3),
    }


def run_training(
    config: dict[str, Any],
    run_id: str,
    seed: int | None = None,
    manifest_path: str | Path | None = None,
    output_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Execute deterministic preprocessing + PyTorch adaptation and save Engine B bundle."""
    t_start = time.perf_counter()
    tcfg = config["training"]
    effective_seed = int(seed if seed is not None else tcfg.get("defaultSeed", 42))
    _set_deterministic_seed(effective_seed)

    m_path = Path(manifest_path).resolve() if manifest_path else (DATASETS_DIR / "manifest.json").resolve()
    manifest = load_manifest(m_path)
    datasets_root = m_path.parent

    speaker_filter = config.get("targetSpeakerFilter")
    lang_filter = set(config.get("supportedLanguages") or [config["language"]])
    filtered_items = [
        it
        for it in manifest.get("items", [])
        if (not speaker_filter or it.get("speakerId") == speaker_filter)
        and (it.get("language") in lang_filter)
    ]
    if not filtered_items:
        raise ValueError(
            f"No dataset clips matched speaker={speaker_filter}, languages={sorted(lang_filter)}"
        )

    filtered_manifest = dict(manifest)
    filtered_manifest["items"] = filtered_items
    val_report = validate_manifest_audio(filtered_manifest, datasets_root)
    if not val_report["passedItems"]:
        raise ValueError("Audio validation rejected all matching training clips")

    normalized_items = normalize_manifest_transcripts(val_report["passedItems"])
    splits = build_splits(
        normalized_items,
        seed=effective_seed,
        train_ratio=float(tcfg.get("trainRatio", 0.66)),
        val_ratio=float(tcfg.get("valRatio", 0.17)),
        test_ratio=float(tcfg.get("testRatio", 0.17)),
    )

    kokoro = get_kokoro_instance()
    base_voice = config["baseVoice"]
    language = config["language"]
    base_style_tensor = resolve_base_style_tensor(kokoro, base_voice)

    train_items = splits["train"]
    val_items = splits["val"] or splits["train"][:1]
    probe_text = train_items[0]["transcript"]
    (
        anchor_names,
        anchor_tensors,
        anchor_env_shifts,
        anchor_mfcc_shifts,
        style_to_spec,
        style_to_mfcc,
    ) = _build_anchor_acoustic_basis(kokoro, base_voice, language, probe_text)

    train_targets = _extract_clip_targets(train_items, datasets_root, base_voice)
    val_targets = _extract_clip_targets(val_items, datasets_root, base_voice)

    model = EngineBAdaptationModule(
        anchor_env_shifts=anchor_env_shifts,
        anchor_mfcc_shifts=anchor_mfcc_shifts,
        style_to_spec=style_to_spec,
        style_to_mfcc=style_to_mfcc,
    )
    optimizer = torch.optim.AdamW(
        [
            {"params": [model.anchor_logits], "lr": float(tcfg.get("anchorLr", 0.12))},
            {"params": [model.delta_style], "lr": float(tcfg.get("styleLr", 0.015))},
            {"params": [model.eq_gains_db], "lr": float(tcfg.get("eqLr", 0.09))},
            {"params": [model.speed_delta, model.output_gain_db], "lr": float(tcfg.get("prosodyLr", 0.02))},
        ],
        weight_decay=0.0,
    )

    epochs = int(tcfg.get("epochs", 45))
    style_reg_w = float(tcfg.get("styleRegWeight", 0.015))
    eq_smooth_w = float(tcfg.get("eqSmoothnessWeight", 0.025))

    loss_history: list[dict[str, Any]] = []
    best_val_loss = float("inf")
    best_epoch = 1
    best_state: dict[str, torch.Tensor] | None = None

    for epoch in range(1, epochs + 1):
        model.train()
        optimizer.zero_grad()
        train_loss = _compute_loss(model, train_targets, style_reg_w, eq_smooth_w)
        train_loss.backward()
        optimizer.step()

        model.eval()
        with torch.no_grad():
            val_loss = _compute_loss(model, val_targets, style_reg_w, eq_smooth_w)

        t_val = round(float(train_loss.item()), 6)
        v_val = round(float(val_loss.item()), 6)
        loss_history.append({"epoch": epoch, "trainLoss": t_val, "valLoss": v_val})

        if v_val < best_val_loss:
            best_val_loss = v_val
            best_epoch = epoch
            best_state = copy.deepcopy(model.state_dict())

    if best_state is not None:
        model.load_state_dict(best_state)

    with torch.no_grad():
        weights = model.anchor_weights().detach().cpu().numpy().astype(np.float32)
        manifold_style = np.tensordot(weights, anchor_tensors, axes=(0, 0)).astype(np.float32)

        delta_256 = model.delta_style.detach().cpu().numpy().astype(np.float32)
        norm = float(np.linalg.norm(delta_256))
        max_norm = 0.35
        if norm > max_norm:
            delta_256 = (delta_256 * (max_norm / norm)).astype(np.float32)

        residual_tensor = np.broadcast_to(
            delta_256.reshape(1, 1, STYLE_DIM), (STYLE_SLOTS, 1, STYLE_DIM)
        ).copy()
        style_vector = (manifold_style + residual_tensor).astype(np.float32)
        style_delta = (style_vector - base_style_tensor).astype(np.float32)
        style_vector_256 = style_vector.mean(axis=(0, 1)).astype(np.float32)

        eq_freq_hz = np.asarray(DEFAULT_EQ_FREQS_HZ, dtype=np.float32)
        eq_gains_db = np.clip(model.eq_gains_db.detach().cpu().numpy(), -6.0, 6.0).astype(np.float32)
        speed_mult = float(np.clip(1.0 + model.speed_delta.detach().item(), 0.85, 1.15))
        output_gain_db = float(np.clip(model.output_gain_db.detach().item(), -6.0, 6.0))
        target_lufs = float(tcfg.get("targetLufs", -18.0))
        prosody_params = np.array([speed_mult, 0.0, target_lufs, output_gain_db], dtype=np.float32)

    bundle_dir = (
        Path(output_dir).resolve()
        if output_dir
        else (RUNS_DIR / config["modelSlug"] / run_id / "bundle").resolve()
    )

    eq_summary = _summarize_acoustic_eq(eq_gains_db, target_lufs)
    final_entry = loss_history[-1]
    duration_sec = round(time.perf_counter() - t_start, 4)

    bundle_config = {
        "model_slug": config["modelSlug"],
        "voice_slug": config["voiceSlug"],
        "version": config["version"],
        "display_name": config.get("displayName", config["modelSlug"]),
        "description": config.get("description", ""),
        "run_id": run_id,
        "base_model": config["baseModel"],
        "base_voice": base_voice,
        "blend_voices": [
            {"voiceId": vid, "weight": round(float(w), 4)}
            for vid, w in zip(anchor_names, weights)
        ],
        "language": language,
        "supported_languages": list(config["supportedLanguages"]),
        "sample_rate": SAMPLE_RATE,
        "seed": effective_seed,
        "dataset_name": manifest["name"],
        "dataset_version": manifest["version"],
        "split_counts": splits["counts"],
        "acoustic_eq_profile": eq_summary,
        "training_summary": {
            "epochsCompleted": epochs,
            "bestEpoch": best_epoch,
            "finalTrainLoss": final_entry["trainLoss"],
            "finalValLoss": final_entry["valLoss"],
            "bestValLoss": best_val_loss,
        },
    }

    checkpoint = EngineBCheckpoint(
        config=bundle_config,
        style_vector=style_vector,
        style_vector_256=style_vector_256,
        style_delta=style_delta,
        eq_freq_hz=eq_freq_hz,
        eq_gains_db=eq_gains_db,
        prosody_params=prosody_params,
    )
    saved_paths = save_checkpoint_bundle(bundle_dir, checkpoint)
    with saved_paths["config"].open("r", encoding="utf-8") as fh:
        saved_cfg = json.load(fh)
    saved_cfg["acoustic_eq"].update(eq_summary)
    saved_cfg["created_at"] = datetime.now(timezone.utc).isoformat()
    with saved_paths["config"].open("w", encoding="utf-8") as fh:
        json.dump(saved_cfg, fh, indent=2, sort_keys=True)
        fh.write("\n")

    return {
        "runId": run_id,
        "targetSlug": config["modelSlug"],
        "voiceSlug": config["voiceSlug"],
        "version": config["version"],
        "baseModel": config["baseModel"],
        "baseVoice": base_voice,
        "datasetName": manifest["name"],
        "datasetVersion": manifest["version"],
        "seed": effective_seed,
        "bundleDir": str(bundle_dir),
        "weightsPath": str(saved_paths["weights"]),
        "configPath": str(saved_paths["config"]),
        "weightsSha256": saved_cfg["weights_sha256"],
        "epochsCompleted": epochs,
        "bestEpoch": best_epoch,
        "finalTrainLoss": final_entry["trainLoss"],
        "finalValLoss": final_entry["valLoss"],
        "bestValLoss": best_val_loss,
        "lossHistory": loss_history,
        "splits": splits,
        "durationSec": duration_sec,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Train a Vaani Engine B acoustic adaptation checkpoint")
    parser.add_argument("--config", required=True, help="Experiment config path or slug")
    parser.add_argument("--run-id", required=True, help="Training run identifier")
    parser.add_argument("--seed", type=int, default=None, help="Random seed override")
    parser.add_argument("--manifest", default=None, help="Optional dataset manifest.json path")
    parser.add_argument("--output-dir", default=None, help="Checkpoint bundle output directory")
    args = parser.parse_args()

    cfg = load_experiment_config(args.config)
    result = run_training(
        config=cfg,
        run_id=args.run_id,
        seed=args.seed,
        manifest_path=args.manifest,
        output_dir=args.output_dir,
    )
    print(
        json.dumps(
            {
                k: v
                for k, v in result.items()
                if k not in ("lossHistory", "splits")
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
