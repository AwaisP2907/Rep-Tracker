"""
analyzer.py — Rep Tracker Threshold Analyzer (batch mode)
─────────────────────────────────────────────────────────────────────
Reads all session_*.csv files in the current folder, groups them
by exercise, and outputs the exact ExerciseConfig lines to paste
into your firmware.

HOW TO USE:
  python analyzer.py              ← processes all CSVs in folder
  python analyzer.py CURL         ← only analyze CURL sessions
  python analyzer.py session_CURL_20260423_143022.csv  ← single file

WHAT IT OUTPUTS:
  One firmware config line per exercise, ready to paste in.
─────────────────────────────────────────────────────────────────────
"""

import csv
import os
import sys
import glob
import statistics
from collections import defaultdict

# Minimum reps in a file to be considered valid data
MIN_REPS = 5
MIN_SAMPLES = 200

# ─────────────────────────────────────────────────────────────────────

def load_session(filepath):
    """Load a CSV and return (raw_rows, rep_rows). Returns None if too short."""
    rows = []
    try:
        with open(filepath, "r") as f:
            reader = csv.DictReader(f)
            for row in reader:
                rows.append(row)
    except Exception as e:
        print(f"  ⚠  Could not read {filepath}: {e}")
        return None, None

    raw_rows = [r for r in rows if r.get("event_type") == "RAW"]
    rep_rows = [r for r in rows if r.get("event_type") == "REP"]

    if len(rep_rows) < MIN_REPS:
        return None, None  # Skip short/aborted sessions
    if len(raw_rows) < MIN_SAMPLES:
        return None, None

    return raw_rows, rep_rows


def analyze_exercise(exercise, sessions):
    """
    Given a list of (raw_rows, rep_rows) tuples for one exercise,
    compute recommended firmware thresholds.
    """
    all_peaks     = []
    all_durations = []
    all_axes      = []
    total_reps    = 0

    for raw_rows, rep_rows in sessions:
        for r in rep_rows:
            try:
                peak = float(r["peak"])
                dur  = int(r["duration_ms"])
                axis = r["axis"].strip()
                if peak > 0 and dur > 0:
                    all_peaks.append(peak)
                    all_durations.append(dur)
                    all_axes.append(axis)
                    total_reps += 1
            except (ValueError, KeyError):
                pass

    if not all_peaks:
        print(f"  ⚠  {exercise}: no usable rep events found")
        return None

    # Dominant axis
    axis_counts = defaultdict(int)
    for a in all_axes:
        axis_counts[a] += 1
    dominant_axis = max(axis_counts, key=axis_counts.get)

    # Remove top/bottom 10% outliers. A single mis-swung rep during data
    # collection should not skew the threshold used for every future rep.
    all_peaks.sort()
    trim = max(1, len(all_peaks) // 10)
    trimmed_peaks = all_peaks[trim:-trim] if len(all_peaks) > 2 * trim else all_peaks

    all_durations.sort()
    trimmed_durs = all_durations[trim:-trim] if len(all_durations) > 2 * trim else all_durations

    mean_peak = statistics.mean(trimmed_peaks)
    min_peak  = min(trimmed_peaks)
    max_peak  = max(trimmed_peaks)
    std_peak  = statistics.stdev(trimmed_peaks) if len(trimmed_peaks) > 1 else 0

    mean_dur  = statistics.mean(trimmed_durs)
    min_dur   = min(trimmed_durs)

    # ── Threshold recommendations ──────────────────────────────────
    # threshHigh: trigger point — set at mean - 1 std so normal reps always trigger
    thresh_high = max(30.0, mean_peak - std_peak)
    # threshLow:  reset point — where motion ends (turnaround)
    thresh_low  = min(thresh_high * 0.25, 20.0)
    # debounceMs: prevent double-counting — slightly less than shortest rep
    debounce_ms = max(200, int(min_dur * 0.75))
    # grinderMs:  slow rep threshold — 1.5× mean duration
    grinder_ms  = int(mean_dur * 1.5)

    return {
        "exercise":    exercise,
        "total_reps":  total_reps,
        "num_sessions": len(sessions),
        "mean_peak":   mean_peak,
        "min_peak":    min_peak,
        "max_peak":    max_peak,
        "std_peak":    std_peak,
        "thresh_high": thresh_high,
        "thresh_low":  thresh_low,
        "debounce_ms": debounce_ms,
        "grinder_ms":  grinder_ms,
        "axis":        dominant_axis,
    }


def print_results(results):
    """Print a human-readable summary and the firmware config lines."""
    print("\n" + "═" * 60)
    print("  THRESHOLD ANALYSIS RESULTS")
    print("═" * 60)

    firmware_lines = []

    for r in results:
        if r is None:
            continue

        print(f"\n  ┌── {r['exercise']} ({'sessions: ' + str(r['num_sessions'])}, {r['total_reps']} reps)")
        print(f"  │   Peak gyro   : {r['min_peak']:.0f} – {r['max_peak']:.0f} °/s  (mean {r['mean_peak']:.0f}, σ {r['std_peak']:.0f})")
        print(f"  │   Dominant axis: {r['axis']}")
        print(f"  │")
        print(f"  │   threshHigh  = {r['thresh_high']:.1f}")
        print(f"  │   threshLow   = {r['thresh_low']:.1f}")
        print(f"  │   debounceMs  = {r['debounce_ms']}")
        print(f"  │   grinderMs   = {r['grinder_ms']}")
        print(f"  └──")

        # Firmware ExerciseConfig line
        name_padded = f'"{r["exercise"]}"'
        line = (
            f'  {{ {name_padded:<18}, AXIS_{r["axis"]}, '
            f'{r["thresh_high"]:.1f}f, {r["thresh_low"]:.1f}f, '
            f'{r["debounce_ms"]}, {r["grinder_ms"]}, 2 }},'
        )
        firmware_lines.append((r["exercise"], line))

    print("\n" + "═" * 60)
    print("  FIRMWARE CONFIG — paste into ExerciseConfig[] array:")
    print("═" * 60)
    for exercise, line in firmware_lines:
        print(line)
    print()


# ─────────────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────────────

def main():
    # Determine which files to process
    if len(sys.argv) >= 2:
        arg = sys.argv[1]
        if arg.endswith(".csv"):
            # Single file
            files = [arg]
        else:
            # Filter by exercise name
            files = glob.glob(f"session_{arg.upper()}_*.csv")
            if not files:
                print(f"No CSV files found for exercise: {arg}")
                sys.exit(1)
    else:
        # All session CSVs in current folder
        files = sorted(glob.glob("session_*.csv"))
        if not files:
            print("No session_*.csv files found in current folder.")
            print("Run ble_logger.py first to capture data.")
            sys.exit(1)

    print(f"\n  Found {len(files)} session file(s)")

    # Group by exercise
    exercise_sessions = defaultdict(list)
    skipped = 0

    for filepath in files:
        basename = os.path.basename(filepath)
        # Filename format: session_EXERCISE_YYYYMMDD_HHMMSS.csv
        parts = basename.replace(".csv", "").split("_")
        exercise = parts[1] if len(parts) >= 2 else "UNKNOWN"

        raw_rows, rep_rows = load_session(filepath)
        if raw_rows is None:
            print(f"  ⚠  Skipping {basename} (too short or too few reps)")
            skipped += 1
            continue

        exercise_sessions[exercise].append((raw_rows, rep_rows))
        print(f"  ✓  {basename}  ({len(rep_rows)} reps, {len(raw_rows)} samples)")

    if skipped:
        print(f"\n  {skipped} file(s) skipped (aborted or incomplete sessions)")

    # Analyze each exercise
    results = []
    for exercise, sessions in sorted(exercise_sessions.items()):
        result = analyze_exercise(exercise, sessions)
        results.append(result)

    print_results(results)


if __name__ == "__main__":
    main()
