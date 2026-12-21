"""Independent synthetic motor demo. No database, research files or network inputs."""
import time

START = time.perf_counter()
import hashlib
import json
import os
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest

from features import FEATURE_COLUMNS, RAW_COLUMNS, build_baselines, build_features

DIRECTORY = Path(__file__).resolve().parent / "generated"
MODEL = DIRECTORY / "demo.joblib"
VERSION = "motor-demo-v1"
TRAIN_SEED, EVAL_SEED = 80471, 50197
CENTER = np.array([2.8, 58., 9., 1760.])
SCALE = np.array([0.22, 2.5, 0.65, 32.])
SCENARIOS = ("normal", "bearing", "vibration", "thermal", "current", "rpm", "combined")
ACTIONS = (
    "Inspect bearing lubrication and alignment.",
    "Inspect motor ventilation and cooling.",
    "Check electrical load and winding current.",
    "Check the drive controller and speed feedback.",
)


def generate(name, count, seed, step=None):
    rng = np.random.default_rng(seed)
    offsets = rng.normal(size=(count, 4))
    if step is not None:
        offsets *= 0.18  # low-noise interactive controls
    severity = rng.uniform(4, 8, count)
    if name == "bearing":
        offsets[:, 0] += np.linspace(1, 8, count) if step is None else min(8, 1 + step * .5)
    elif name in SCENARIOS[2:6]:
        axis = SCENARIOS.index(name) - 2
        offsets[:, axis] += severity * (-1 if name == "rpm" else 1)
    elif name == "combined":
        offsets += severity[:, None] * [1, 1, 1, -1]
    elif name != "normal":
        raise ValueError("Unknown synthetic scenario")
    return [dict(zip(RAW_COLUMNS, row.tolist())) for row in np.round(CENTER + SCALE * offsets, 4)]


def peak_deviation(matrix):
    standardized = (matrix[RAW_COLUMNS].to_numpy() - CENTER) / SCALE
    return np.max(np.abs(standardized), axis=1, keepdims=True)


def scores(bundle, rows):
    matrix = build_features(rows, bundle["baselines"])
    # The second forest prevents a single extreme reading being diluted by normal channels.
    joint = -bundle["model"].score_samples(matrix)
    peak = -bundle["peak_model"].score_samples(peak_deviation(matrix))
    return (joint + peak) / 2


def evaluate(bundle):
    rates = {}
    for i, name in enumerate(SCENARIOS):
        samples = generate(name, 400, EVAL_SEED + i)
        rates[name] = int((scores(bundle, samples) >= bundle["threshold"]).sum())
    return {"per_scenario": 400, "flagged": rates, "false_positive_rate": rates["normal"] / 400,
            "detection_rate": (sum(rates.values()) - rates["normal"]) / 2400}


def fit():
    import pandas as pd

    rows = generate("normal", 2400, TRAIN_SEED)
    baselines = build_baselines(pd.DataFrame(rows))
    features = build_features(rows, baselines)
    model = IsolationForest(n_estimators=128, random_state=TRAIN_SEED, n_jobs=1).fit(features)
    peak_model = IsolationForest(n_estimators=64, random_state=TRAIN_SEED + 1, n_jobs=1).fit(peak_deviation(features))
    training_scores = scores(dict(model=model, peak_model=peak_model, baselines=baselines), rows)
    threshold = float(np.quantile(training_scores, .98))
    return dict(model=model, peak_model=peak_model, baselines=baselines, threshold=threshold, version=VERSION,
                feature_columns=FEATURE_COLUMNS, seed=TRAIN_SEED, evaluation_seed=EVAL_SEED,
                training_rows=len(rows), provenance="Independent synthetic motor generator",
                training_sha256=hashlib.sha256(features.to_numpy().tobytes()).hexdigest())


@lru_cache(maxsize=1)
def load():
    bundle = joblib.load(MODEL)
    if (bundle["version"] != VERSION or bundle["feature_columns"] != FEATURE_COLUMNS
            or list(bundle["model"].feature_names_in_) != FEATURE_COLUMNS
            or bundle["model"].n_features_in_ != 13 or not 0 < bundle["threshold"] < .7):
        raise ValueError("Incompatible demonstration model")
    return bundle


def predict(reading):
    values = np.array([reading[key] for key in RAW_COLUMNS], dtype=float)
    if (not np.isfinite(values).all() or (values < [0, -50, 0, 1]).any()
            or (values > [100, 250, 500, 20000]).any()):
        raise ValueError("Reading outside demonstration sensor limits")
    bundle = load()
    score = float(scores(bundle, [reading])[0])
    threshold = bundle["threshold"]
    # A display index from the forest score. No scenario label enters the estimator.
    risk = int(np.interp(score, [0.39, threshold, .725, .79], [0, 35, 75, 100]))
    axis = int(np.argmax(abs((values - CENTER) / SCALE)))
    return dict(model_version=VERSION, source="synthetic", anomaly_score=round(score, 6),
                is_anomaly=score >= threshold, risk=risk, threshold=threshold,
                recommendation=ACTIONS[axis] if score >= threshold else "Continue monitoring.")


@lru_cache(maxsize=1)
def validate():
    normal = predict(generate("normal", 1, 100, 0)[0])
    combined = predict(generate("combined", 1, 100, 0)[0])
    if normal["risk"] >= 35 or combined["risk"] < 75:
        raise ValueError("Demo inference smoke check failed")
    return True


def train():
    start = time.perf_counter()
    bundle = fit()
    seconds = time.perf_counter() - start
    evaluation = evaluate(bundle)
    DIRECTORY.mkdir(exist_ok=True)
    temporary = MODEL.with_suffix(".tmp")
    joblib.dump(bundle, temporary, compress=3)
    temporary.replace(MODEL)
    load.cache_clear()
    validate.cache_clear()
    validate()
    manifest = {k: v for k, v in bundle.items() if k not in ("model", "peak_model")}
    manifest.update(evaluation=evaluation, fit_seconds=seconds, total_seconds=time.perf_counter() - START,
                    model_sha256=hashlib.sha256(MODEL.read_bytes()).hexdigest())
    if os.name == "posix":
        import resource
        manifest["linux_peak_mib"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    report = json.dumps(manifest, indent=2, allow_nan=False)
    (DIRECTORY / "manifest.json").write_text(report, encoding="utf8")
    print(report)


if __name__ == "__main__":
    train()
