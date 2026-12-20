from pathlib import Path

import joblib
import numpy as np
import pandas as pd


# ============================================================
# Configuration
# ============================================================

BASE_DIR = Path(__file__).resolve().parent

DATASET = BASE_DIR / "ims_features.csv"
MODEL_PATH = BASE_DIR / "models" / "ims_isolation_forest.joblib"
SCALER_PATH = BASE_DIR / "models" / "ims_scaler.joblib"

OUTPUT = BASE_DIR / "ims_predictions.csv"


# ============================================================
# Main
# ============================================================

def main():

    print("=" * 70)
    print("NEXFACTORY - IMS MODEL PREDICTION TEST")
    print("=" * 70)

    # --------------------------------------------------------
    # Load dataset
    # --------------------------------------------------------

    print("\nLoading dataset...")

    df = pd.read_csv(DATASET)

    print(f"Rows: {len(df)}")
    print(f"Columns: {len(df.columns)}")

    # --------------------------------------------------------
    # Load model
    # --------------------------------------------------------

    print("\nLoading trained model...")

    model = joblib.load(MODEL_PATH)
    scaler = joblib.load(SCALER_PATH)

    print(f"Model: {type(model).__name__}")
    print(f"Scaler: {type(scaler).__name__}")

    # --------------------------------------------------------
    # Feature selection
    # --------------------------------------------------------

    feature_columns = [
        column
        for column in df.columns
        if column.startswith("ch")
        and any(
            column.endswith(suffix)
            for suffix in [
                "_mean",
                "_std",
                "_rms",
                "_peak",
                "_peak_to_peak",
                "_kurtosis",
                "_crest_factor",
            ]
        )
    ]

    # Keep the exact 56-feature order used during training
    metadata_path = BASE_DIR / "models" / "ims_model_metadata.json"

    import json

    with open(metadata_path, "r", encoding="utf-8") as f:
        metadata = json.load(f)

    feature_columns = metadata["features"]

    print(f"\nFeatures used: {len(feature_columns)}")

    # --------------------------------------------------------
    # Prepare data
    # --------------------------------------------------------

    X = df[feature_columns].copy()

    # Safety check
    missing = [
        feature
        for feature in feature_columns
        if feature not in df.columns
    ]

    if missing:
        raise ValueError(
            f"Missing required features: {missing}"
        )

    # Replace invalid values
    X = X.replace(
        [np.inf, -np.inf],
        np.nan
    )

    X = X.fillna(0)

    # --------------------------------------------------------
    # Scale
    # --------------------------------------------------------

    X_scaled = scaler.transform(X)

    # --------------------------------------------------------
    # Predict
    # --------------------------------------------------------

    print("\nRunning predictions...")

    predictions = model.predict(X_scaled)

    # Isolation Forest:
    #  1  = normal
    # -1  = anomaly

    anomaly_scores = model.decision_function(X_scaled)

    df["prediction"] = predictions

    df["is_anomaly"] = (
        predictions == -1
    )

    df["anomaly_score"] = anomaly_scores

    # --------------------------------------------------------
    # Save
    # --------------------------------------------------------

    df.to_csv(
        OUTPUT,
        index=False
    )

    # --------------------------------------------------------
    # Summary
    # --------------------------------------------------------

    anomaly_count = int(
        (df["prediction"] == -1).sum()
    )

    normal_count = int(
        (df["prediction"] == 1).sum()
    )

    print("\n" + "=" * 70)
    print("PREDICTION COMPLETE")
    print("=" * 70)

    print(f"\nTotal observations: {len(df)}")
    print(f"Normal:             {normal_count}")
    print(f"Anomalies:          {anomaly_count}")
    print(
        f"Anomaly rate:       "
        f"{anomaly_count / len(df) * 100:.2f}%"
    )

    # --------------------------------------------------------
    # Dataset-wise anomaly rate
    # --------------------------------------------------------

    print("\nDataset-wise anomaly summary:")

    summary = (
        df.groupby("dataset")
        .agg(
            observations=("prediction", "size"),
            anomalies=("is_anomaly", "sum"),
            mean_score=("anomaly_score", "mean"),
            min_score=("anomaly_score", "min"),
        )
    )

    summary["anomaly_rate_%"] = (
        summary["anomalies"]
        / summary["observations"]
        * 100
    )

    print(
        summary.to_string(
            float_format=lambda x: f"{x:.4f}"
        )
    )

    # --------------------------------------------------------
    # Most anomalous observations
    # --------------------------------------------------------

    print("\nMost anomalous observations:")

    most_anomalous = (
        df.sort_values(
            "anomaly_score",
            ascending=True
        )
        [
            [
                "file",
                "dataset",
                "timestamp",
                "anomaly_score",
                "prediction",
            ]
        ]
        .head(20)
    )

    print(
        most_anomalous.to_string(
            index=False
        )
    )

    print(f"\nOutput: {OUTPUT}")

    print("\nDONE")


if __name__ == "__main__":
    main()