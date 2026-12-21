from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

import joblib
import pandas as pd
import psycopg2
from sklearn.ensemble import IsolationForest

from features import build_baselines, build_features


ROOT = Path(__file__).resolve().parents[1]
MODEL_PATH = Path(__file__).parent / "models" / "isolation_forest.joblib"
MIN_ROWS = 10
MIN_UNIQUE_TIMESTAMPS = 5
MIN_UNIQUE_MACHINES = 2


def load_root_env() -> None:
    env_path = ROOT / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"'))


def load_telemetry() -> pd.DataFrame:
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RuntimeError("DATABASE_URL is required")
    with psycopg2.connect(database_url) as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT device_uuid, vibration_rms, temperature_celsius,
                       current_amps, rpm, timestamp
                FROM telemetry
                ORDER BY timestamp
                """
            )
            rows = cursor.fetchall()
            columns = [description[0] for description in cursor.description]
    return pd.DataFrame(rows, columns=columns)


def train() -> dict[str, object]:
    load_root_env()
    telemetry = load_telemetry()
    unique_timestamps = telemetry["timestamp"].nunique()
    unique_machines = telemetry["device_uuid"].nunique()
    if len(telemetry) < MIN_ROWS or unique_timestamps < MIN_UNIQUE_TIMESTAMPS or unique_machines < MIN_UNIQUE_MACHINES:
        result = {
            "status": "insufficient_training_data",
            "rows": len(telemetry),
            "unique_timestamps": int(unique_timestamps),
            "unique_machines": int(unique_machines),
            "requirements": {
                "minimum_rows": MIN_ROWS,
                "minimum_unique_timestamps": MIN_UNIQUE_TIMESTAMPS,
                "minimum_unique_machines": MIN_UNIQUE_MACHINES,
            },
        }
        print(json.dumps(result))
        return result

    baselines = build_baselines(telemetry)
    features = build_features(telemetry, baselines)
    estimator = IsolationForest(n_estimators=200, contamination="auto", random_state=42)
    estimator.fit(features)
    trained_at = datetime.now(timezone.utc).isoformat()
    artifact = {
        "model": estimator,
        "model_name": "IsolationForest",
        "model_version": trained_at,
        "trained_at": trained_at,
        "baselines": baselines,
        "feature_columns": list(features.columns),
        "training_rows": len(telemetry),
    }
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, MODEL_PATH)
    result = {"status": "trained", "training_rows": len(telemetry), "trained_at": trained_at, "model_path": str(MODEL_PATH)}
    print(json.dumps(result))
    return result


if __name__ == "__main__":
    train()