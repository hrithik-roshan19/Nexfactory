from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import joblib

from features import build_features


MODEL_PATH = Path(__file__).parent / "models" / "isolation_forest.joblib"


def load_artifact() -> dict[str, Any] | None:
    if not MODEL_PATH.exists():
        return None
    return joblib.load(MODEL_PATH)


def predict(telemetry: dict[str, float]) -> dict[str, Any]:
    artifact = load_artifact()
    if artifact is None:
        raise RuntimeError("Isolation Forest model is not trained")

    features = build_features([telemetry], artifact["baselines"])
    estimator = artifact["model"]
    prediction = int(estimator.predict(features)[0])
    raw_anomaly_value = float(-estimator.decision_function(features)[0])
    anomaly_score = 1.0 / (1.0 + math.exp(-raw_anomaly_value * 5.0))

    return {
        "is_anomaly": prediction == -1,
        "anomaly_score": round(max(0.0, min(1.0, anomaly_score)), 6),
        "model": artifact["model_name"],
        "model_name": artifact["model_name"],
        "model_version": artifact["model_version"],
        "trained_at": artifact["trained_at"],
    }