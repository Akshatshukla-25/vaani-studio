"""Deterministic stratified train/val/test splitter."""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path
from typing import Any


def _deterministic_key(clip_id: str, seed: int) -> str:
    digest = hashlib.sha256(f"{seed}:{clip_id}".encode("utf-8")).hexdigest()
    return f"{digest}:{clip_id}"


def build_splits(
    items: list[dict[str, Any]],
    seed: int = 42,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    stratify_by: tuple[str, ...] = ("language", "speakerId"),
) -> dict[str, Any]:
    """Create deterministic stratified train/val/test splits across dataset items."""
    if not items:
        raise ValueError("Cannot split an empty item list")
    total_ratio = train_ratio + val_ratio + test_ratio
    if abs(total_ratio - 1.0) > 1e-6:
        raise ValueError(f"Split ratios must sum to 1.0, got {total_ratio}")

    groups: dict[tuple[str, ...], list[dict[str, Any]]] = defaultdict(list)
    for item in items:
        key = tuple(str(item.get(field, "default")) for field in stratify_by)
        groups[key].append(item)

    train: list[dict[str, Any]] = []
    val: list[dict[str, Any]] = []
    test: list[dict[str, Any]] = []

    for group_key in sorted(groups.keys()):
        group_items = sorted(groups[group_key], key=lambda x: _deterministic_key(str(x["clipId"]), seed))
        n = len(group_items)
        if n == 1:
            train.extend(group_items)
        elif n == 2:
            train.append(group_items[0])
            val.append(group_items[1])
        else:
            n_val = max(1, int(round(n * val_ratio)))
            n_test = max(1, int(round(n * test_ratio)))
            if n_val + n_test >= n:
                n_val = 1
                n_test = 1
            n_train = n - n_val - n_test
            train.extend(group_items[:n_train])
            val.extend(group_items[n_train : n_train + n_val])
            test.extend(group_items[n_train + n_val :])

    return {
        "seed": int(seed),
        "counts": {"train": len(train), "val": len(val), "test": len(test), "total": len(items)},
        "train": train,
        "val": val,
        "test": test,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build deterministic train/val/test splits")
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--output", required=False)
    args = parser.parse_args()

    path = Path(args.manifest).resolve()
    with path.open("r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    splits = build_splits(manifest.get("items", []), seed=args.seed)
    if args.output:
        out_path = Path(args.output).resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        with out_path.open("w", encoding="utf-8") as fh:
            json.dump(splits, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
    print(json.dumps({"seed": splits["seed"], "counts": splits["counts"]}, indent=2))


if __name__ == "__main__":
    main()
