from pathlib import Path
import json
import joblib
import numpy as np
import pandas as pd

from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import silhouette_score


# ============================================================
# Configuration
# ============================================================

BASE_DIR = Path(__file__).resolve().parent

INPUT = BASE_DIR / "ims_features.csv"

MODEL_DIR = BASE_DIR / "models"
MODEL_DIR.mkdir(exist_ok=True)

MODEL_PATH = MODEL_DIR / "ims_isolation_forest.joblib"
SCALER_PATH = MODEL_DIR / "ims_scaler.joblib"
METADATA_PATH = MODEL_DIR / "ims_model_metadata.json"

RANDOM_STATE = 42

# Fraction reserved for chronological evaluation
TEST_FRACTION = 0.20


# ============================================================
# Feature selection
# ============================================================

def get_feature_columns(df):
    """
    Select vibration-derived numerical features.

    We intentionally exclude:
      - file
      - dataset
      - timestamp
      - channels
      - samples_per_channel

    These are metadata rather than vibration characteristics.
    """

    feature_columns = []

    for column in df.columns:

        if column.startswith("ch") and any(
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
        ):
            feature_columns.append(column)

    return feature_columns


# ============================================================
# Main training
# ============================================================

def main():

    print("=" * 70)
    print("NEXFACTORY - IMS BEARING MODEL TRAINING")
    print("=" * 70)

    # --------------------------------------------------------
    # Load dataset
    # --------------------------------------------------------

    if not INPUT.exists():
        raise FileNotFoundError(
            f"Dataset not found: {INPUT}"
        )

    df = pd.read_csv(INPUT)

    print(f"\nDataset loaded: {INPUT}")
    print(f"Rows: {len(df)}")
    print(f"Columns: {len(df.columns)}")

    # --------------------------------------------------------
    # Parse timestamp
    # --------------------------------------------------------

    df["timestamp"] = pd.to_datetime(
        df["timestamp"],
        errors="coerce"
    )

    df = df.dropna(
        subset=["timestamp"]
    )

    # --------------------------------------------------------
    # Sort chronologically
    # --------------------------------------------------------

    df = df.sort_values(
        ["dataset", "timestamp"]
    ).reset_index(drop=True)

    # --------------------------------------------------------
    # Select features
    # --------------------------------------------------------

    feature_columns = get_feature_columns(df)

    print(
        f"\nSelected vibration features: "
        f"{len(feature_columns)}"
    )

    for feature in feature_columns:
        print(f"  - {feature}")

    if not feature_columns:
        raise RuntimeError(
            "No vibration features found."
        )

    # --------------------------------------------------------
    # Convert to numeric
    # --------------------------------------------------------

    X = df[feature_columns].apply(
        pd.to_numeric,
        errors="coerce"
    )

    # --------------------------------------------------------
    # Replace invalid values
    # --------------------------------------------------------

    X = X.replace(
        [np.inf, -np.inf],
        np.nan
    )

    # Median imputation
    X = X.fillna(
        X.median()
    )

    # --------------------------------------------------------
    # Remove constant features
    # --------------------------------------------------------

    constant_features = [
        column
        for column in X.columns
        if X[column].nunique() <= 1
    ]

    if constant_features:

        print(
            f"\nRemoving "
            f"{len(constant_features)} constant features:"
        )

        for feature in constant_features:
            print(f"  - {feature}")

        X = X.drop(
            columns=constant_features
        )

        feature_columns = [
            feature
            for feature in feature_columns
            if feature not in constant_features
        ]

    # --------------------------------------------------------
    # Chronological train/test split
    # --------------------------------------------------------

    split_index = int(
        len(X) * (1 - TEST_FRACTION)
    )

    X_train = X.iloc[:split_index].copy()
    X_test = X.iloc[split_index:].copy()

    df_train = df.iloc[:split_index].copy()
    df_test = df.iloc[split_index:].copy()

    print("\nChronological split:")
    print(f"Training rows: {len(X_train)}")
    print(f"Testing rows:  {len(X_test)}")

    print(
        f"Training period: "
        f"{df_train['timestamp'].min()} → "
        f"{df_train['timestamp'].max()}"
    )

    print(
        f"Testing period:  "
        f"{df_test['timestamp'].min()} → "
        f"{df_test['timestamp'].max()}"
    )

    # --------------------------------------------------------
    # Scaling
    # --------------------------------------------------------

    scaler = StandardScaler()

    X_train_scaled = scaler.fit_transform(
        X_train
    )

    X_test_scaled = scaler.transform(
        X_test
    )

    # --------------------------------------------------------
    # Train Isolation Forest
    # --------------------------------------------------------

    print("\nTraining Isolation Forest...")

    model = IsolationForest(
        n_estimators=300,
        contamination="auto",
        random_state=RANDOM_STATE,
        n_jobs=-1
    )

    model.fit(
        X_train_scaled
    )

    print("Training complete.")

    # --------------------------------------------------------
    # Predictions
    # --------------------------------------------------------

    train_prediction = model.predict(
        X_train_scaled
    )

    test_prediction = model.predict(
        X_test_scaled
    )

    # sklearn:
    # +1 = normal
    # -1 = anomaly

    train_anomalies = int(
        np.sum(train_prediction == -1)
    )

    test_anomalies = int(
        np.sum(test_prediction == -1)
    )

    train_anomaly_rate = (
        train_anomalies / len(train_prediction)
    )

    test_anomaly_rate = (
        test_anomalies / len(test_prediction)
    )

    # --------------------------------------------------------
    # Decision scores
    # --------------------------------------------------------

    train_scores = model.decision_function(
        X_train_scaled
    )

    test_scores = model.decision_function(
        X_test_scaled
    )

    # Lower Isolation Forest decision score
    # indicates more anomalous observations.

    # --------------------------------------------------------
    # Save models
    # --------------------------------------------------------

    joblib.dump(
        model,
        MODEL_PATH
    )

    joblib.dump(
        scaler,
        SCALER_PATH
    )

    # --------------------------------------------------------
    # Metadata
    # --------------------------------------------------------

    metadata = {

        "model_name": "IsolationForest",

        "model_type": "IMS vibration anomaly detection",

        "training_dataset": "IMS Bearing Dataset",

        "total_rows": int(len(df)),

        "training_rows": int(len(X_train)),

        "testing_rows": int(len(X_test)),

        "feature_count": int(len(feature_columns)),

        "features": feature_columns,

        "constant_features_removed": constant_features,

        "train_anomalies": train_anomalies,

        "test_anomalies": test_anomalies,

        "train_anomaly_rate": float(
            train_anomaly_rate
        ),

        "test_anomaly_rate": float(
            test_anomaly_rate
        ),

        "train_score_mean": float(
            np.mean(train_scores)
        ),

        "test_score_mean": float(
            np.mean(test_scores)
        ),

        "train_score_min": float(
            np.min(train_scores)
        ),

        "test_score_min": float(
            np.min(test_scores)
        ),

        "train_score_max": float(
            np.max(train_scores)
        ),

        "test_score_max": float(
            np.max(test_scores)
        ),

        "random_state": RANDOM_STATE,

        "n_estimators": 300,

        "contamination": "auto",

        "split_method": "chronological",

        "test_fraction": TEST_FRACTION,

        "warning": (
            "This model detects vibration anomalies. "
            "It is not an accuracy-certified industrial "
            "failure prediction model."
        )
    }

    with open(
        METADATA_PATH,
        "w",
        encoding="utf-8"
    ) as file:

        json.dump(
            metadata,
            file,
            indent=2
        )

    # --------------------------------------------------------
    # Final report
    # --------------------------------------------------------

    print("\n" + "=" * 70)
    print("TRAINING COMPLETE")
    print("=" * 70)

    print(
        f"\nTotal observations: "
        f"{len(df)}"
    )

    print(
        f"Training observations: "
        f"{len(X_train)}"
    )

    print(
        f"Testing observations: "
        f"{len(X_test)}"
    )

    print(
        f"\nFeatures used: "
        f"{len(feature_columns)}"
    )

    print(
        f"Training anomalies: "
        f"{train_anomalies} "
        f"({train_anomaly_rate:.2%})"
    )

    print(
        f"Testing anomalies: "
        f"{test_anomalies} "
        f"({test_anomaly_rate:.2%})"
    )

    print(
        f"\nTrain score mean: "
        f"{np.mean(train_scores):.6f}"
    )

    print(
        f"Test score mean: "
        f"{np.mean(test_scores):.6f}"
    )

    print("\nArtifacts:")

    print(
        f"Model:  {MODEL_PATH}"
    )

    print(
        f"Scaler: {SCALER_PATH}"
    )

    print(
        f"Metadata: {METADATA_PATH}"
    )

    print("\nDONE")


if __name__ == "__main__":
    main()