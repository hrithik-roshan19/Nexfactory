from __future__ import annotations

import json
import math
import os
import sys
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
IMS_DIR = ROOT / "IMS"
MODEL_PATH = IMS_DIR / "models" / "ims_isolation_forest.joblib"
SCALER_PATH = IMS_DIR / "models" / "ims_scaler.joblib"
METADATA_PATH = IMS_DIR / "models" / "ims_model_metadata.json"
MIN_SAMPLES = 32
CHANNEL_COUNT = 8

if str(IMS_DIR) not in sys.path:
    sys.path.insert(0, str(IMS_DIR))

from extract_ims_features import extract_features  # noqa: E402


def _require_artifacts() -> None:
    missing = [
        path.name
        for path in (MODEL_PATH, SCALER_PATH, METADATA_PATH)
        if not path.exists()
    ]
    if missing:
        raise FileNotFoundError(f"IMS model artifacts missing: {', '.join(missing)}")


@lru_cache(maxsize=1)
def load_ims_artifacts() -> tuple[Any, Any, dict[str, Any]]:
    _require_artifacts()
    model = joblib.load(MODEL_PATH)
    scaler = joblib.load(SCALER_PATH)
    with METADATA_PATH.open("r", encoding="utf-8") as metadata_file:
        metadata = json.load(metadata_file)
    features = metadata.get("features", [])
    if (len(set(features)) != 56 or metadata.get("feature_count") != 56
            or list(scaler.feature_names_in_) != features or model.n_features_in_ != 56):
        raise ValueError("IMS model metadata must contain exactly 56 features")
    return model, scaler, metadata


def _normalized_risk(decision_score: float) -> float:
    # Isolation Forest decision scores are lower for more anomalous samples.
    bounded_score = max(-10.0, min(10.0, decision_score))
    return 1.0 / (1.0 + math.exp(bounded_score * 8.0))


def _risk_level(risk_score: int) -> str:
    if risk_score >= 75:
        return "CRITICAL"
    if risk_score >= 50:
        return "HIGH"
    if risk_score >= 25:
        return "MEDIUM"
    return "LOW"


def _recommended_action(risk_level: str) -> str:
    return {
        "LOW": "Continue normal monitoring",
        "MEDIUM": "Increase monitoring frequency",
        "HIGH": "Schedule maintenance inspection",
        "CRITICAL": "Immediate maintenance investigation",
    }[risk_level]


def _extract_window_features(vibration: list[list[float]]) -> pd.DataFrame:
    window = np.asarray(vibration, dtype=np.float64)
    if window.ndim != 2 or window.shape[1] != CHANNEL_COUNT:
        raise ValueError("vibration must contain rows with exactly 8 channel values")
    if window.shape[0] < MIN_SAMPLES:
        raise ValueError(f"vibration must contain at least {MIN_SAMPLES} samples")
    if not np.isfinite(window).all():
        raise ValueError("vibration must contain only finite numeric values")

    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False, dir=IMS_DIR) as temporary_file:
            temporary_path = Path(temporary_file.name)
        np.savetxt(temporary_path, window)
        extracted = extract_features(temporary_path)
    finally:
        if temporary_path and temporary_path.exists():
            temporary_path.unlink()

    if not extracted:
        raise ValueError("Unable to calculate IMS vibration features")
    return pd.DataFrame([{feature: extracted.get(feature) for feature in load_ims_artifacts()[2]["features"]}])


def predict_ims(vibration: list[list[float]]) -> dict[str, Any]:
    model, scaler, metadata = load_ims_artifacts()
    features = _extract_window_features(vibration)
    if not np.isfinite(features.to_numpy(dtype=float)).all():
        raise ValueError("Incomplete IMS features")
    ordered_features = metadata["features"]
    scaled_features = scaler.transform(features[ordered_features])

    prediction = int(model.predict(scaled_features)[0])
    decision_score = float(model.decision_function(scaled_features)[0])
    normalized_risk = _normalized_risk(decision_score)
    risk_score = int(round(normalized_risk * 100))
    risk_level = _risk_level(risk_score)

    return {
        "prediction": prediction,
        "is_anomaly": prediction == -1,
        "anomaly_score": round(decision_score, 6),
        "anomaly_score_normalized": round(normalized_risk, 6),
        "risk_score": risk_score,
        "risk_level": risk_level,
        "health_index": 100 - risk_score,
        "recommended_action": _recommended_action(risk_level),
        "model_name": metadata.get("model_name", "IsolationForest"),
        "model_version": metadata.get("model_version"),
        "feature_count": len(ordered_features),
        "sample_count": len(vibration),
    }


def get_ims_model_health() -> dict[str, Any]:
    exists = {
        "model": MODEL_PATH.exists(),
        "scaler": SCALER_PATH.exists(),
        "metadata": METADATA_PATH.exists(),
    }
    try:
        _, _, metadata = load_ims_artifacts()
        return {
            "status": "ok",
            "model_loaded": True,
            "model_exists": exists["model"],
            "scaler_exists": exists["scaler"],
            "metadata_exists": exists["metadata"],
            "model_name": metadata.get("model_name"),
            "feature_count": len(metadata.get("features", [])),
        }
    except Exception:
        load_ims_artifacts.cache_clear()
        return {
            "status": "degraded",
            "model_loaded": False,
            "model_exists": exists["model"],
            "scaler_exists": exists["scaler"],
            "metadata_exists": exists["metadata"],
            "error": "Missing or incompatible IMS artifacts",
        }