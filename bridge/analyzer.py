"""
analyzer.py: derive per-exercise thresholds from logged sessions.

Reads raw gyro logs (session_*.csv, written by ble_logger.py), runs them
through the same bias, axis and projection steps as the firmware
(rep_detector.py), and works out the thresholds for the projected signal.

HOW TO USE:
  python analyzer.py              all sessions in ../data/sessions
  python analyzer.py CURL         only CURL sessions
  python analyzer.py some/folder  sessions in another folder

WHAT IT OUTPUTS:
  Per exercise: the numbers the thresholds were derived from, and the
  rep count each session gets with them. Then the config lines to paste
  into firmware/esp32_rep_tracker.ino and bridge/rep_detector.py.

RULES (the same for every exercise):
  threshHigh  = half of the median rep peak
  threshLow   = a quarter of threshHigh
  grinderMin  = a sixth of threshHigh
  debounceMs  = half of the rep period
  grinderMs   = 1.5 x the longest time a logged rep stayed in motion
"""

import csv
import glob
import os
import sys
from collections import defaultdict

from rep_detector import (ExerciseConfig, PrincipalAxisDetector,
                          RepStateMachine, SAMPLE_MS)

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                        "..", "data", "sessions")

MIN_SAMPLES = 500

# Log files are named by whatever was typed into ble_logger.py.
EXERCISE_ALIASES = {"OHP": "OVERHEAD", "PRESS": "OVERHEAD", "CURL2": "CURL"}

EXERCISE_NAMES = {
    "BENCH": "Bench Press", "CURL": "Bicep Curl", "LATERAL": "Lateral Raise",
    "OVERHEAD": "Overhead Press", "ROW": "Cable Row", "TRICEP": "Tricep Pushdown",
}

PEAK_FRACTION = 0.5        # threshHigh as a share of the median rep peak
LOW_RATIO = 0.25           # threshLow as a share of threshHigh
GRINDER_MIN_RATIO = 1 / 6  # grinderMin as a share of threshHigh
DEBOUNCE_PERIODS = 0.5     # debounce as a share of the rep period
GRINDER_FACTOR = 1.5       # grinderMs as a multiple of the longest rep

FIRST_GUESS_START_RATE = 40.0   # deg/s, only used on the first pass
SEGMENT_DEBOUNCE_MS = 200       # for measuring peaks, not for counting
NO_GRINDER_MS = 10 ** 9


def exercise_from_filename(path):
    """session_CURL_20260423_175750.csv -> CURL"""
    parts = os.path.basename(path).replace(".csv", "").split("_")
    raw = parts[1].split()[0].upper() if len(parts) > 1 else "UNKNOWN"
    return EXERCISE_ALIASES.get(raw, raw)


def load_session(path):
    """Returns the raw gyro samples of one log as (gx, gy, gz) tuples."""
    samples = []
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            if row.get("event_type") != "RAW":
                continue
            try:
                samples.append((float(row["gx"]), float(row["gy"]), float(row["gz"])))
            except (ValueError, KeyError):
                pass
    return samples


def find_sessions(arg=None):
    """Returns the session files selected by the command-line argument."""
    if arg and os.path.isdir(arg):
        return sorted(glob.glob(os.path.join(arg, "session_*.csv")))
    files = sorted(glob.glob(os.path.join(DATA_DIR, "session_*.csv")))
    if arg:
        files = [f for f in files if exercise_from_filename(f) == arg.upper()]
    return files


def project(samples, start_rate):
    """Runs samples through the detector's bias, axis and projection
    steps. Returns the projected signal the state machine would see."""
    cfg = ExerciseConfig("", "", start_rate, 0.0, 0, NO_GRINDER_MS, 0.0)
    detector = PrincipalAxisDetector(cfg, record=True)
    for i, (gx, gy, gz) in enumerate(samples):
        detector.sample(gx, gy, gz, i * SAMPLE_MS)
    return [value for _, value in detector.trace]


def count_reps(signal, cfg):
    """Runs a projected signal through the state machine."""
    machine = RepStateMachine(cfg)
    events = []
    for i, value in enumerate(signal):
        event = machine.step(value, i * SAMPLE_MS)
        if event:
            events.append(event)
    return events


def segment_config(high):
    return ExerciseConfig("", "", high, LOW_RATIO * high, SEGMENT_DEBOUNCE_MS,
                          NO_GRINDER_MS, GRINDER_MIN_RATIO * high)


def percentile(values, pct):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * pct / 100))]


def median(values):
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return 0.5 * (ordered[mid - 1] + ordered[mid])


def rep_period_ms(signal):
    """Time for one full rep: the lag (0.6 s to 6 s) at which the signal
    best matches a shifted copy of itself (autocorrelation peak)."""
    step = 2   # every second sample is enough and four times faster
    x = signal[::step]
    mean = sum(x) / len(x)
    x = [v - mean for v in x]
    n = len(x)
    first_lag = 600 // (SAMPLE_MS * step)
    last_lag = min(6000 // (SAMPLE_MS * step), n // 2)
    scores = []
    for lag in range(first_lag, last_lag):
        scores.append(sum(x[i] * x[i + lag] for i in range(n - lag)))
    best = None
    for i in range(1, len(scores) - 1):
        if scores[i] > scores[i - 1] and scores[i] >= scores[i + 1]:
            if best is None or scores[i] > scores[best]:
                best = i
    if best is None:
        return None
    return (first_lag + best) * SAMPLE_MS * step


def derive_config(key, sessions, peak_fraction=PEAK_FRACTION):
    """Works out one exercise's thresholds from its logged sessions.

    sessions is a list of sample lists. Returns (config, details).
    """
    # The detector starts estimating the axis when the gyro magnitude
    # first exceeds threshHigh, which is the number being derived here.
    # So start from a guess and repeat until it settles.
    start_rate = FIRST_GUESS_START_RATE
    for _ in range(3):
        signals = [project(s, start_rate) for s in sessions]
        peaks = []
        for signal in signals:
            rough_high = 0.5 * percentile(signal, 97)
            peaks += [e["peak"] for e in count_reps(signal, segment_config(rough_high))]
        if not peaks:
            return None, None
        high = peak_fraction * median(peaks)
        start_rate = high

    durations = []
    for signal in signals:
        durations += [e["duration_ms"] for e in count_reps(signal, segment_config(high))]
    periods = [p for p in (rep_period_ms(s) for s in signals) if p]
    if not durations or not periods:
        return None, None

    high = round(high, 1)
    cfg = ExerciseConfig(
        key=key,
        name=EXERCISE_NAMES.get(key, key.title()),
        thresh_high=high,
        thresh_low=round(LOW_RATIO * high, 1),
        debounce_ms=int(round(DEBOUNCE_PERIODS * median(periods) / 10.0)) * 10,
        grinder_ms=int(round(GRINDER_FACTOR * max(durations) / 10.0)) * 10,
        grinder_min=round(GRINDER_MIN_RATIO * high, 1),
    )
    details = {
        "median_peak": median(peaks),
        "min_peak": min(peaks),
        "max_peak": max(peaks),
        "periods_ms": periods,
        "longest_ms": max(durations),
    }
    return cfg, details


def count_session(samples, cfg):
    """Rep events the detector gives for one logged session."""
    detector = PrincipalAxisDetector(cfg)
    events = []
    for i, (gx, gy, gz) in enumerate(samples):
        events += detector.sample(gx, gy, gz, i * SAMPLE_MS)
    return events


def main():
    arg = sys.argv[1] if len(sys.argv) > 1 else None
    files = find_sessions(arg)
    if not files:
        print("No session_*.csv files found. Run ble_logger.py first.")
        sys.exit(1)

    by_exercise = defaultdict(list)
    for path in files:
        samples = load_session(path)
        if len(samples) < MIN_SAMPLES:
            print(f"  Skipping {os.path.basename(path)} (too short)")
            continue
        by_exercise[exercise_from_filename(path)].append((path, samples))

    print(f"\n  {sum(len(v) for v in by_exercise.values())} session(s), "
          f"{len(by_exercise)} exercise(s)")

    configs = []
    for key in sorted(by_exercise):
        sessions = [samples for _, samples in by_exercise[key]]
        cfg, d = derive_config(key, sessions)
        if cfg is None:
            print(f"\n  {key}: no reps found, skipped")
            continue
        configs.append(cfg)

        periods = ", ".join(f"{p / 1000:.2f}" for p in d["periods_ms"])
        print(f"\n  {key} ({len(sessions)} session(s))")
        print(f"    Rep peak     : {d['min_peak']:.0f} to {d['max_peak']:.0f} deg/s "
              f"(median {d['median_peak']:.0f})")
        print(f"    Rep period   : {periods} s")
        print(f"    Longest rep in motion: {d['longest_ms']} ms")
        print(f"    threshHigh   = {cfg.thresh_high:.1f}")
        print(f"    threshLow    = {cfg.thresh_low:.1f}")
        print(f"    debounceMs   = {cfg.debounce_ms}")
        print(f"    grinderMs    = {cfg.grinder_ms}")
        print(f"    grinderMin   = {cfg.grinder_min:.1f}")

        counts = [len(count_session(s, cfg)) for s in sessions]
        print(f"    Reps counted per session with these values: {counts}")

        # How much does the count move if threshHigh were a bit lower or
        # higher? A count that moves is a sign the signal is marginal.
        for fraction in (0.4, 0.6):
            other, _ = derive_config(key, sessions, peak_fraction=fraction)
            counts = [len(count_session(s, other)) for s in sessions]
            print(f"    ... with threshHigh at {fraction:.1f} x peak "
                  f"({other.thresh_high:.1f}): {counts}")

    print("\n" + "-" * 60)
    print("  FIRMWARE: paste into EXERCISES[] in esp32_rep_tracker.ino")
    print("-" * 60)
    for c in configs:
        key = '"' + c.key + '",'
        name = '"' + c.name + '",'
        print(f"  {{ {key:<11} {name:<18} {c.thresh_high:.1f}f, {c.thresh_low:.1f}f, "
              f"{c.debounce_ms}, {c.grinder_ms}, {c.grinder_min:.1f}f }},")

    print("\n" + "-" * 60)
    print("  PYTHON: paste into EXERCISES in rep_detector.py")
    print("-" * 60)
    for c in configs:
        key = '"' + c.key + '":'
        args = f'"{c.key}",'
        name = '"' + c.name + '",'
        print(f"    {key:<11} ExerciseConfig({args:<11} {name:<18} {c.thresh_high:.1f}, "
              f"{c.thresh_low:.1f}, {c.debounce_ms}, {c.grinder_ms}, {c.grinder_min:.1f}),")
    print()


if __name__ == "__main__":
    main()
