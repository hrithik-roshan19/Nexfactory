from pathlib import Path

import numpy as np
import pandas as pd


# ============================================================
# Configuration
# ============================================================

BASE_DIR = Path(r"C:\projects\NexFactory\IMS")

INPUT_FILE = BASE_DIR / "ims_degradation_analysis.csv"
OUTPUT_FILE = BASE_DIR / "ims_risk_analysis.csv"


# ============================================================
# Configuration
# ============================================================

ROLLING_WINDOW = 20


# ============================================================
# Helper functions
# ============================================================

def normalize_series(series):
    """
    Robust min-max normalization using percentiles.

    This prevents a few extreme vibration values from
    dominating the complete risk score.
    """

    series = pd.to_numeric(series, errors="coerce")

    low = series.quantile(0.05)
    high = series.quantile(0.95)

    if pd.isna(low) or pd.isna(high) or high <= low:
        return pd.Series(
            np.zeros(len(series)),
            index=series.index
        )

    normalized = (series - low) / (high - low)

    return normalized.clip(0.0, 1.0)


def calculate_risk(group):
    """
    Calculate temporal machine risk for one dataset.
    """

    group = group.sort_values("timestamp").copy()

    # --------------------------------------------------------
    # 1. Anomaly risk
    # --------------------------------------------------------

    # Isolation Forest prediction:
    # -1 = anomaly
    #  1 = normal

    anomaly_binary = (
        group["prediction"] == -1
    ).astype(float)

    anomaly_rolling = (
        anomaly_binary
        .rolling(
            ROLLING_WINDOW,
            min_periods=1
        )
        .mean()
    )

    # Isolation Forest decision_function is lower for more anomalous rows.
    anomaly_score_risk = normalize_series(
        -group["anomaly_score"]
    )

    # --------------------------------------------------------
    # 2. Vibration severity
    # --------------------------------------------------------

    rms_risk = normalize_series(
        group["ch1_rms"]
    )

    peak_risk = normalize_series(
        group["ch1_peak"]
    )

    kurtosis_risk = normalize_series(
        group["ch1_kurtosis"]
    )

    crest_risk = normalize_series(
        group["ch1_crest_factor"]
    )

    # --------------------------------------------------------
    # 3. Existing degradation signal
    # --------------------------------------------------------

    degradation_risk = normalize_series(
        group["degradation_score"]
    )

    health_risk = (
        1 - pd.to_numeric(group["health_index"], errors="coerce") / 100
    ).clip(0.0, 1.0).fillna(0.0)

    # --------------------------------------------------------
    # 4. Combine signals
    # --------------------------------------------------------

    risk_score = (
        0.22 * anomaly_rolling
        + 0.13 * anomaly_score_risk
        + 0.13 * rms_risk
        + 0.10 * peak_risk
        + 0.08 * kurtosis_risk
        + 0.08 * crest_risk
        + 0.15 * degradation_risk
        + 0.11 * health_risk
    )

    risk_score = (
        risk_score
        .clip(0.0, 1.0)
    )

    group["rolling_anomaly_rate"] = (
        anomaly_rolling
    )

    group["anomaly_score_risk"] = anomaly_score_risk
    group["rms_risk"] = rms_risk
    group["peak_risk"] = peak_risk
    group["kurtosis_risk"] = kurtosis_risk
    group["crest_risk"] = crest_risk
    group["degradation_risk"] = degradation_risk

    group["risk_score"] = (
        risk_score * 100
    )

    # --------------------------------------------------------
    # 5. Risk classification
    # --------------------------------------------------------

    conditions = [
        group["risk_score"] < 25,
        group["risk_score"] < 50,
        group["risk_score"] < 75,
        group["risk_score"] >= 75,
    ]

    choices = [
        "LOW",
        "MEDIUM",
        "HIGH",
        "CRITICAL",
    ]

    group["risk_level"] = np.select(
        conditions,
        choices,
        default="UNKNOWN"
    )

    # --------------------------------------------------------
    # 6. Recommended action
    # --------------------------------------------------------

    action_conditions = [
        group["risk_level"] == "LOW",
        group["risk_level"] == "MEDIUM",
        group["risk_level"] == "HIGH",
        group["risk_level"] == "CRITICAL",
    ]

    action_choices = [
        "Continue normal monitoring",
        "Increase monitoring frequency",
        "Schedule maintenance inspection",
        "Immediate maintenance investigation",
    ]

    group["recommended_action"] = np.select(
        action_conditions,
        action_choices,
        default="Review machine condition",
    )

    return group


# ============================================================
# Main
# ============================================================

def main():

    print("=" * 70)
    print("NEXFACTORY - IMS MACHINE RISK ANALYSIS")
    print("=" * 70)

    # --------------------------------------------------------
    # Load data
    # --------------------------------------------------------

    if not INPUT_FILE.exists():

        print()
        print("ERROR: Input file not found:")
        print(INPUT_FILE)
        return

    print()
    print("Loading degradation analysis...")

    df = pd.read_csv(
        INPUT_FILE,
        parse_dates=["timestamp"]
    )

    print(f"Rows: {len(df)}")
    print(f"Columns: {len(df.columns)}")

    required_columns = [
        "dataset",
        "timestamp",
        "prediction",
        "anomaly_score",
        "ch1_rms",
        "ch1_peak",
        "ch1_kurtosis",
        "ch1_crest_factor",
        "degradation_score",
        "health_index",
    ]

    missing = [
        column
        for column in required_columns
        if column not in df.columns
    ]

    if missing:

        print()
        print("ERROR: Missing required columns:")

        for column in missing:
            print(f"  - {column}")

        return

    # --------------------------------------------------------
    # Clean and impute safely
    # --------------------------------------------------------

    df = df.dropna(subset=["dataset", "timestamp"]).copy()
    df["prediction"] = pd.to_numeric(
        df["prediction"], errors="coerce"
    ).fillna(1)

    numeric_columns = [
        "anomaly_score",
        "ch1_rms",
        "ch1_peak",
        "ch1_kurtosis",
        "ch1_crest_factor",
        "degradation_score",
        "health_index",
    ]
    for column in numeric_columns:
        df[column] = pd.to_numeric(df[column], errors="coerce")
        median = df[column].median()
        df[column] = df[column].fillna(
            0.0 if pd.isna(median) else median
        )

    df = df.sort_values(
        by=["dataset", "timestamp"]
    ).reset_index(drop=True)

    # --------------------------------------------------------
    # Calculate risk
    # --------------------------------------------------------

    print()
    print("Calculating machine risk...")

    groups = []

    for dataset_name, group in df.groupby(
        "dataset",
        sort=False
    ):

        print(
            f"  Processing {dataset_name}: "
            f"{len(group)} observations"
        )

        result = calculate_risk(group)

        groups.append(result)

    result_df = pd.concat(
        groups,
        ignore_index=True
    )

    # --------------------------------------------------------
    # Save
    # --------------------------------------------------------

    result_df.to_csv(
        OUTPUT_FILE,
        index=False
    )

    # --------------------------------------------------------
    # Summary
    # --------------------------------------------------------

    print()
    print("=" * 70)
    print("RISK ANALYSIS COMPLETE")
    print("=" * 70)

    print()
    print(f"Output: {OUTPUT_FILE}")
    print(f"Total observations: {len(result_df)}")

    print()
    print("Risk distribution:")

    print(
        result_df["risk_level"]
        .value_counts()
        .to_string()
    )

    print()
    print("Dataset summary:")

    summary = (
        result_df
        .groupby("dataset")
        .agg(
            observations=("risk_score", "size"),
            avg_risk=("risk_score", "mean"),
            max_risk=("risk_score", "max"),
            anomaly_rate=(
                "rolling_anomaly_rate",
                "mean"
            ),
            final_risk=(
                "risk_score",
                "last"
            ),
            final_risk_level=(
                "risk_level",
                "last"
            ),
        )
    )

    print(
        summary.to_string()
    )

    final_row = result_df.sort_values("timestamp").iloc[-1]
    print()
    print(f"Final risk: {final_row['risk_score']:.2f}/100")
    print(f"Final risk level: {final_row['risk_level']}")
    print(f"Rolling anomaly rate: {final_row['rolling_anomaly_rate'] * 100:.2f}%")
    print(f"Current health index: {final_row['health_index']:.2f}/100")

    # --------------------------------------------------------
    # Latest machine state
    # --------------------------------------------------------

    print()
    print("-" * 70)
    print("LATEST MACHINE STATE")
    print("-" * 70)

    latest = (
        result_df
        .sort_values("timestamp")
        .groupby("dataset")
        .tail(1)
    )

    for _, row in latest.iterrows():

        print()
        print(row["dataset"])

        print(
            f"  Timestamp       : "
            f"{row['timestamp']}"
        )

        print(
            f"  Risk score      : "
            f"{row['risk_score']:.2f}/100"
        )

        print(
            f"  Risk level      : "
            f"{row['risk_level']}"
        )

        print(
            f"  Health index    : "
            f"{row['health_index']:.2f}/100"
        )

        print(
            f"  Anomaly rate    : "
            f"{row['rolling_anomaly_rate'] * 100:.2f}%"
        )

        print(
            f"  Recommended     : "
            f"{row['recommended_action']}"
        )

    print()
    print("=" * 70)
    print("DONE")
    print("=" * 70)


if __name__ == "__main__":
    main()