from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


RAW_COLUMNS = [
    "vibration_rms",
    "temperature_celsius",
    "current_amps",
    "rpm",
]

FEATURE_COLUMNS = [
    "vibration_rms",
    "temperature_celsius",
    "current_amps",
    "rpm",
    "vibration_deviation",
    "temperature_deviation",
    "current_deviation",
    "rpm_deviation",
    "vibration_deviation_normalized",
    "temperature_deviation_normalized",
    "current_deviation_normalized",
    "rpm_deviation_normalized",
    "vibration_to_rpm",
]


def build_baselines(frame: pd.DataFrame) -> dict[str, float]:
    return {column: float(frame[column].median()) for column in RAW_COLUMNS}


def _safe_scale(value: pd.Series, baseline: float) -> pd.Series:
    scale = max(abs(baseline), 1e-6)
    return value / scale


def build_features(
    records: pd.DataFrame | list[dict[str, Any]],
    baselines: dict[str, float] | None = None,
) -> pd.DataFrame:
    frame = pd.DataFrame(records).copy()
    missing = [column for column in RAW_COLUMNS if column not in frame.columns]
    if missing:
        raise ValueError(f"Missing telemetry fields: {', '.join(missing)}")

    frame = frame[RAW_COLUMNS].apply(pd.to_numeric, errors="coerce")
    if frame.isna().any().any() or not np.isfinite(frame.to_numpy()).all():
        raise ValueError("Telemetry features must be finite numbers")

    baselines = baselines or build_baselines(frame)
    features = frame.copy()
    names = {
        "vibration_rms": "vibration",
        "temperature_celsius": "temperature",
        "current_amps": "current",
        "rpm": "rpm",
    }
    for column in RAW_COLUMNS:
        deviation = features[column] - baselines[column]
        name = names[column]
        features[f"{name}_deviation"] = deviation
        features[f"{name}_deviation_normalized"] = _safe_scale(deviation, baselines[column])

    features["vibration_to_rpm"] = features["vibration_rms"] / features["rpm"].abs().clip(lower=1e-6)
    return features[FEATURE_COLUMNS]