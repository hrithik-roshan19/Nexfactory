from pathlib import Path
import json
import numpy as np
import pandas as pd


# ============================================================
# NexFactory - Robust IMS Health & Degradation Analysis
# ============================================================

BASE_DIR = Path(r"C:\projects\NexFactory\IMS")

FEATURE_FILE = BASE_DIR / "ims_features.csv"
PREDICTION_FILE = BASE_DIR / "ims_predictions.csv"

OUTPUT_FILE = BASE_DIR / "ims_degradation_analysis.csv"
SUMMARY_FILE = BASE_DIR / "ims_degradation_summary.json"


# ============================================================
# Configuration
# ============================================================

VIBRATION_FEATURES = [
    "ch1_rms",
    "ch1_std",
    "ch1_peak",
    "ch1_peak_to_peak",
    "ch1_kurtosis",
    "ch1_crest_factor",
]

ROLLING_WINDOW = 25

# Number of consecutive bad observations
WARNING_PERSISTENCE = 5
CRITICAL_PERSISTENCE = 15


# ============================================================
# Load data
# ============================================================

def load_data():

    if not FEATURE_FILE.exists():
        raise FileNotFoundError(
            f"Feature file not found: {FEATURE_FILE}"
        )

    if not PREDICTION_FILE.exists():
        raise FileNotFoundError(
            f"Prediction file not found: {PREDICTION_FILE}"
        )

    features = pd.read_csv(FEATURE_FILE)

    predictions = pd.read_csv(PREDICTION_FILE)

    features["timestamp"] = pd.to_datetime(
        features["timestamp"],
        errors="coerce"
    )

    predictions["timestamp"] = pd.to_datetime(
        predictions["timestamp"],
        errors="coerce"
    )

    # Keep only prediction information needed
    prediction_columns = [
        "file",
        "anomaly_score",
        "prediction",
    ]

    prediction_columns = [
        c for c in prediction_columns
        if c in predictions.columns
    ]

    df = features.merge(
        predictions[prediction_columns],
        on="file",
        how="left"
    )

    df = df.sort_values(
        ["dataset", "timestamp"]
    ).reset_index(drop=True)

    return df


# ============================================================
# Global feature severity
# ============================================================

def calculate_global_severity(df):
    """
    Calculate severity using global dataset distribution.

    Important:
    We DO NOT normalize every dataset independently.
    """

    severity_columns = []

    for feature in VIBRATION_FEATURES:

        if feature not in df.columns:
            continue

        values = pd.to_numeric(
            df[feature],
            errors="coerce"
        )

        # Robust global reference
        q25 = values.quantile(0.25)
        q50 = values.quantile(0.50)
        q75 = values.quantile(0.75)
        q95 = values.quantile(0.95)

        # Avoid division problems
        scale = max(
            q95 - q50,
            1e-9
        )

        severity = (
            (values - q50) / scale
        )

        severity = severity.clip(
            lower=0,
            upper=1
        )

        column = f"{feature}_severity"

        df[column] = severity

        severity_columns.append(column)

        print(
            f"{feature}: "
            f"median={q50:.6f}, "
            f"q95={q95:.6f}"
        )

    return df, severity_columns


# ============================================================
# Rolling degradation
# ============================================================

def calculate_temporal_health(
    group,
    severity_columns
):

    group = group.sort_values(
        "timestamp"
    ).copy()

    # --------------------------------------------------------
    # Instantaneous severity
    # --------------------------------------------------------

    group["instant_severity"] = (
        group[severity_columns]
        .mean(axis=1)
        .clip(0, 1)
    )

    # --------------------------------------------------------
    # Rolling severity
    # --------------------------------------------------------

    group["rolling_severity"] = (
        group["instant_severity"]
        .rolling(
            window=ROLLING_WINDOW,
            min_periods=5
        )
        .mean()
        .bfill()
    )

    # --------------------------------------------------------
    # Rolling anomaly rate
    # --------------------------------------------------------

    if "prediction" in group.columns:

        anomaly_flag = (
            group["prediction"] == -1
        ).astype(float)

        group["rolling_anomaly_rate"] = (
            anomaly_flag
            .rolling(
                window=ROLLING_WINDOW,
                min_periods=5
            )
            .mean()
            .bfill()
        )

    else:

        group["rolling_anomaly_rate"] = 0.0

    # --------------------------------------------------------
    # Combined degradation score
    # --------------------------------------------------------

    group["degradation_score"] = (
        0.75 * group["rolling_severity"]
        +
        0.25 * group["rolling_anomaly_rate"]
    ).clip(0, 1)

    # --------------------------------------------------------
    # Health index
    # --------------------------------------------------------

    group["health_index"] = (
        100 * (1 - group["degradation_score"])
    ).clip(0, 100)

    # --------------------------------------------------------
    # Local trend
    # --------------------------------------------------------

    group["health_slope"] = (
        group["health_index"]
        .diff(ROLLING_WINDOW)
        / ROLLING_WINDOW
    )

    # --------------------------------------------------------
    # Persistent abnormal observations
    # --------------------------------------------------------

    bad = (
        group["degradation_score"] >= 0.60
    )

    warning = (
        group["degradation_score"] >= 0.40
    )

    # Consecutive counts
    group["warning_streak"] = (
        warning
        .astype(int)
        .groupby(
            (~warning).cumsum()
        )
        .cumsum()
    )

    group["critical_streak"] = (
        bad
        .astype(int)
        .groupby(
            (~bad).cumsum()
        )
        .cumsum()
    )

    # --------------------------------------------------------
    # Machine status
    # --------------------------------------------------------

    status = np.full(
        len(group),
        "HEALTHY",
        dtype=object
    )

    status[
        group["warning_streak"]
        >= WARNING_PERSISTENCE
    ] = "WARNING"

    status[
        group["critical_streak"]
        >= CRITICAL_PERSISTENCE
    ] = "CRITICAL"

    group["health_status"] = status

    return group


# ============================================================
# Main
# ============================================================

def main():

    print("=" * 70)
    print("NEXFACTORY - ROBUST IMS HEALTH ANALYSIS")
    print("=" * 70)

    # --------------------------------------------------------
    # Load
    # --------------------------------------------------------

    print("\nLoading data...")

    df = load_data()

    print(
        f"Rows: {len(df)}"
    )

    print(
        f"Columns: {len(df.columns)}"
    )

    # --------------------------------------------------------
    # Validate features
    # --------------------------------------------------------

    available_features = [
        feature
        for feature in VIBRATION_FEATURES
        if feature in df.columns
    ]

    if not available_features:

        raise RuntimeError(
            "No vibration features available."
        )

    print("\nFeatures used:")

    for feature in available_features:

        print(
            f"  - {feature}"
        )

    # --------------------------------------------------------
    # Global severity
    # --------------------------------------------------------

    print(
        "\nCalculating GLOBAL feature severity..."
    )

    df, severity_columns = calculate_global_severity(
        df
    )

    # --------------------------------------------------------
    # Dataset temporal processing
    # --------------------------------------------------------

    print(
        "\nCalculating temporal degradation..."
    )

    groups = []

    for dataset, group in df.groupby(
        "dataset",
        sort=False
    ):

        print(
            f"  {dataset}: "
            f"{len(group)} observations"
        )

        processed = calculate_temporal_health(
            group,
            severity_columns
        )

        groups.append(
            processed
        )

    df = pd.concat(
        groups,
        ignore_index=True
    )

    # --------------------------------------------------------
    # Observation index
    # --------------------------------------------------------

    df["observation_number"] = (
        df.groupby("dataset")
        .cumcount() + 1
    )

    df["progress_pct"] = (
        df.groupby("dataset")["observation_number"]
        .transform(
            lambda x:
            (x - 1)
            / max(len(x) - 1, 1)
            * 100
        )
    )

    # --------------------------------------------------------
    # Save detailed output
    # --------------------------------------------------------

    df.to_csv(
        OUTPUT_FILE,
        index=False
    )

    # --------------------------------------------------------
    # Summary
    # --------------------------------------------------------

    summaries = {}

    for dataset, group in df.groupby(
        "dataset"
    ):

        group = group.sort_values(
            "timestamp"
        )

        health = group[
            "health_index"
        ]

        # Linear trend
        if len(group) >= 2:

            x = np.arange(
                len(group)
            )

            slope = np.polyfit(
                x,
                health.values,
                1
            )[0]

        else:

            slope = 0.0

        anomaly_count = int(
            (
                group["prediction"] == -1
            ).sum()
        )

        warning_count = int(
            (
                group["health_status"]
                == "WARNING"
            ).sum()
        )

        critical_count = int(
            (
                group["health_status"]
                == "CRITICAL"
            ).sum()
        )

        summaries[dataset] = {

            "observations":
                int(len(group)),

            "start":
                str(group["timestamp"].min()),

            "end":
                str(group["timestamp"].max()),

            "initial_health":
                round(
                    float(health.iloc[0]),
                    3
                ),

            "final_health":
                round(
                    float(health.iloc[-1]),
                    3
                ),

            "minimum_health":
                round(
                    float(health.min()),
                    3
                ),

            "mean_health":
                round(
                    float(health.mean()),
                    3
                ),

            "health_change":
                round(
                    float(
                        health.iloc[-1]
                        -
                        health.iloc[0]
                    ),
                    3
                ),

            "trend_slope":
                round(
                    float(slope),
                    6
                ),

            "anomalies":
                anomaly_count,

            "anomaly_rate":
                round(
                    anomaly_count
                    / len(group),
                    6
                ),

            "warning_observations":
                warning_count,

            "critical_observations":
                critical_count,
        }

    # --------------------------------------------------------
    # Global summary
    # --------------------------------------------------------

    summary = {

        "project":
            "NexFactory",

        "dataset":
            "IMS Bearing Dataset",

        "method":
            "Global vibration severity + temporal persistence",

        "total_rows":
            int(len(df)),

        "features":
            available_features,

        "rolling_window":
            ROLLING_WINDOW,

        "warning_persistence":
            WARNING_PERSISTENCE,

        "critical_persistence":
            CRITICAL_PERSISTENCE,

        "datasets":
            summaries,
    }

    with open(
        SUMMARY_FILE,
        "w",
        encoding="utf-8"
    ) as f:

        json.dump(
            summary,
            f,
            indent=4
        )

    # --------------------------------------------------------
    # Console summary
    # --------------------------------------------------------

    print()
    print("=" * 70)
    print("ROBUST HEALTH ANALYSIS COMPLETE")
    print("=" * 70)

    print(
        f"\nDetailed output:"
        f"\n{OUTPUT_FILE}"
    )

    print(
        f"\nSummary output:"
        f"\n{SUMMARY_FILE}"
    )

    print()
    print("-" * 70)
    print("DATASET SUMMARY")
    print("-" * 70)

    for dataset, info in summaries.items():

        print()
        print(dataset)

        print(
            f"  Observations       : "
            f"{info['observations']}"
        )

        print(
            f"  Initial health     : "
            f"{info['initial_health']:.2f}"
        )

        print(
            f"  Final health       : "
            f"{info['final_health']:.2f}"
        )

        print(
            f"  Minimum health     : "
            f"{info['minimum_health']:.2f}"
        )

        print(
            f"  Mean health        : "
            f"{info['mean_health']:.2f}"
        )

        print(
            f"  Health change      : "
            f"{info['health_change']:.2f}"
        )

        print(
            f"  Trend slope        : "
            f"{info['trend_slope']:.6f}"
        )

        print(
            f"  Anomaly rate       : "
            f"{info['anomaly_rate'] * 100:.2f}%"
        )

        print(
            f"  Warning obs.       : "
            f"{info['warning_observations']}"
        )

        print(
            f"  Critical obs.      : "
            f"{info['critical_observations']}"
        )

    # --------------------------------------------------------
    # Latest state
    # --------------------------------------------------------

    print()
    print("-" * 70)
    print("LATEST OBSERVATION")
    print("-" * 70)

    latest = (
        df.sort_values("timestamp")
        .groupby("dataset")
        .tail(1)
    )

    for _, row in latest.iterrows():

        print(
            f"{row['dataset']}: "
            f"Health={row['health_index']:.2f} | "
            f"Status={row['health_status']} | "
            f"Severity={row['degradation_score']:.3f}"
        )

    print()
    print("=" * 70)
    print("DONE")
    print("=" * 70)


if __name__ == "__main__":
    main()