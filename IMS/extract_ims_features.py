from pathlib import Path
import numpy as np
import pandas as pd


# ============================================================
# Configuration
# ============================================================

ROOT = Path(r"C:\projects\NexFactory\IMS\extracted")

OUTPUT = Path(
    r"C:\projects\NexFactory\IMS\ims_features.csv"
)

# None = process ALL files
# Example: 10 = process only first 10 files
MAX_FILES = None

# Print progress after every N files
PROGRESS_INTERVAL = 100


# ============================================================
# Timestamp Parser
# ============================================================

def parse_timestamp(file_path: Path):
    """
    IMS filenames use:

    YYYY.MM.DD.HH.MM.SS

    Example:
    2003.10.22.12.06.24
    """

    try:
        return pd.to_datetime(
            file_path.name.strip(),
            format="%Y.%m.%d.%H.%M.%S",
            errors="coerce"
        )

    except Exception:
        return pd.NaT


# ============================================================
# Dataset Identification
# ============================================================

def get_dataset_name(file_path: Path):
    """
    Detect IMS dataset from the file path.
    """

    parts = [part.lower() for part in file_path.parts]

    if "1st_test" in parts:
        return "1st_test"

    if "2nd_test" in parts:
        return "2nd_test"

    if "3rd_test" in parts:
        return "3rd_test"

    return "unknown"


# ============================================================
# Feature Extraction
# ============================================================

def extract_features(file_path: Path):

    try:

        # ----------------------------------------------------
        # Load raw vibration data
        # ----------------------------------------------------

        data = np.loadtxt(file_path)

        # Convert 1D data to 2D
        if data.ndim == 1:
            data = data.reshape(-1, 1)

        # Safety check
        if data.size == 0:
            print(f"WARNING: Empty file: {file_path}")
            return None

        dataset = get_dataset_name(file_path)
        timestamp = parse_timestamp(file_path)

        # ----------------------------------------------------
        # Base metadata
        # ----------------------------------------------------

        features = {
            "file": file_path.name,
            "dataset": dataset,
            "timestamp": timestamp,
            "channels": data.shape[1],
            "samples_per_channel": data.shape[0],
        }

        # ----------------------------------------------------
        # Feature extraction per channel
        # ----------------------------------------------------

        for ch in range(data.shape[1]):

            x = data[:, ch].astype(np.float64)

            # Remove invalid values
            x = x[np.isfinite(x)]

            if len(x) == 0:
                continue

            # ------------------------------------------------
            # Basic statistics
            # ------------------------------------------------

            mean = np.mean(x)

            std = np.std(x)

            # RMS
            rms = np.sqrt(
                np.mean(np.square(x))
            )

            # Absolute peak
            peak = np.max(
                np.abs(x)
            )

            # Peak-to-peak
            peak_to_peak = np.ptp(x)

            # ------------------------------------------------
            # Kurtosis
            # ------------------------------------------------

            if std > 1e-12:

                z = (
                    (x - mean) / std
                )

                kurtosis = np.mean(
                    np.power(z, 4)
                )

            else:

                kurtosis = 0.0

            # ------------------------------------------------
            # Crest factor
            # ------------------------------------------------

            if rms > 1e-12:

                crest_factor = (
                    peak / rms
                )

            else:

                crest_factor = 0.0

            # ------------------------------------------------
            # Store features
            # ------------------------------------------------

            prefix = f"ch{ch + 1}"

            features[f"{prefix}_mean"] = mean
            features[f"{prefix}_std"] = std
            features[f"{prefix}_rms"] = rms
            features[f"{prefix}_peak"] = peak
            features[
                f"{prefix}_peak_to_peak"
            ] = peak_to_peak
            features[
                f"{prefix}_kurtosis"
            ] = kurtosis
            features[
                f"{prefix}_crest_factor"
            ] = crest_factor

        return features

    except Exception as error:

        print(
            f"ERROR processing "
            f"{file_path}: {error}"
        )

        return None


# ============================================================
# Main
# ============================================================

def main():

    print("=" * 70)
    print("IMS BEARING DATASET - FEATURE EXTRACTION")
    print("=" * 70)

    # --------------------------------------------------------
    # Check dataset directory
    # --------------------------------------------------------

    if not ROOT.exists():

        print()
        print("ERROR: Dataset directory not found:")
        print(ROOT)

        return

    # --------------------------------------------------------
    # Find raw files
    # --------------------------------------------------------

    files = sorted(
        file_path
        for file_path in ROOT.rglob("*")
        if file_path.is_file()
    )

    print()
    print(
        f"Total raw files found: {len(files)}"
    )

    if not files:

        print(
            "ERROR: No raw data files found."
        )

        return

    # --------------------------------------------------------
    # Apply file limit
    # --------------------------------------------------------

    if MAX_FILES is None:

        files_to_process = files

    else:

        files_to_process = files[
            :MAX_FILES
        ]

    print(
        f"Files to process: "
        f"{len(files_to_process)}"
    )

    print()

    # --------------------------------------------------------
    # Process files
    # --------------------------------------------------------

    rows = []

    total = len(files_to_process)

    for index, file_path in enumerate(
        files_to_process,
        start=1
    ):

        result = extract_features(
            file_path
        )

        if result is not None:

            rows.append(result)

        # Progress
        if (
            index % PROGRESS_INTERVAL == 0
            or index == total
        ):

            print(
                f"Progress: "
                f"{index}/{total} "
                f"({index / total * 100:.1f}%)"
            )

    # --------------------------------------------------------
    # Check extraction result
    # --------------------------------------------------------

    if not rows:

        print()
        print(
            "ERROR: No features were extracted."
        )

        return

    # --------------------------------------------------------
    # Create DataFrame
    # --------------------------------------------------------

    df = pd.DataFrame(rows)

    # --------------------------------------------------------
    # Sort data
    # --------------------------------------------------------

    df = df.sort_values(
        by=[
            "dataset",
            "timestamp"
        ],
        na_position="last"
    )

    # --------------------------------------------------------
    # Remove completely duplicated rows
    # --------------------------------------------------------

    before = len(df)

    df = df.drop_duplicates(
        subset=[
            "dataset",
            "file"
        ]
    )

    duplicates_removed = (
        before - len(df)
    )

    # --------------------------------------------------------
    # Ensure output directory exists
    # --------------------------------------------------------

    OUTPUT.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    # --------------------------------------------------------
    # Save CSV
    # --------------------------------------------------------

    df.to_csv(
        OUTPUT,
        index=False
    )

    # ========================================================
    # Summary
    # ========================================================

    print()
    print("=" * 70)
    print("FEATURE EXTRACTION COMPLETE")
    print("=" * 70)

    print(
        f"Rows extracted: {len(df)}"
    )

    print(
        f"Columns: {len(df.columns)}"
    )

    print(
        f"Duplicates removed: "
        f"{duplicates_removed}"
    )

    print(
        f"Output: {OUTPUT}"
    )

    # --------------------------------------------------------
    # Dataset distribution
    # --------------------------------------------------------

    print()
    print("Dataset distribution:")
    print(
        df["dataset"]
        .value_counts()
        .sort_index()
        .to_string()
    )

    # --------------------------------------------------------
    # Timestamp information
    # --------------------------------------------------------

    valid_timestamps = (
        df["timestamp"]
        .notna()
        .sum()
    )

    print()
    print(
        f"Valid timestamps: "
        f"{valid_timestamps}/{len(df)}"
    )

    if valid_timestamps > 0:

        print(
            "Time range:"
        )

        print(
            f"Start: "
            f"{df['timestamp'].min()}"
        )

        print(
            f"End:   "
            f"{df['timestamp'].max()}"
        )

    # --------------------------------------------------------
    # Preview
    # --------------------------------------------------------

    print()
    print("Preview:")

    preview_columns = [
        "file",
        "dataset",
        "timestamp",
        "channels",
        "samples_per_channel",
        "ch1_mean",
        "ch1_std",
        "ch1_rms",
        "ch1_peak",
        "ch1_peak_to_peak",
        "ch1_kurtosis",
        "ch1_crest_factor",
    ]

    available_columns = [
        column
        for column in preview_columns
        if column in df.columns
    ]

    print(
        df[
            available_columns
        ]
        .head(10)
        .to_string(index=False)
    )

    print()
    print("=" * 70)
    print("DONE")
    print("=" * 70)


# ============================================================
# Entry Point
# ============================================================

if __name__ == "__main__":
    main()