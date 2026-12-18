"""
replay.py: run logged sessions through the old and new rep detectors.

The hardware was not available to re-test the new detector on the wrist,
so this replays the raw gyro logs in data/sessions through both:

  old  one hard-coded gyro axis per exercise (the firmware before this
       change), absolute value, two-threshold state machine
  new  principal axis found from the data (rep_detector.py, the same
       algorithm as the current firmware)

It prints five checks:
  1. Rep count per session, old and new, and how far the axis the new
     detector found is from the old hard-coded one.
  2. The same sessions after turning every gyro sample by a fixed 3-D
     rotation, as if the device had been strapped on differently.
  3. Thresholds derived from one session of an exercise, used to count
     the other session.
  4. The new detector in single precision (as on the ESP32), and with
     bias removal switched off.
  5. The new detector when the set starts part-way through the log.

HOW TO USE:
  python replay.py            print the checks
  python replay.py --plot     also save docs/projected_rep.png (needs matplotlib)

The logs hold no hand count. The logging plan was sets of 15 reps
(see CALIBRATION_GUIDE.txt), so 15 is the number to compare against.
Timestamps in the logs are arrival times on the computer, so the replay
uses the firmware's 10 ms sample spacing instead.
"""

import math
import os
import sys
from collections import defaultdict

from analyzer import (derive_config, exercise_from_filename, find_sessions,
                      load_session)
from rep_detector import (EXERCISES, ExerciseConfig, FixedAxisDetector,
                          PrincipalAxisDetector, SAMPLE_MS)

# The table from the firmware before this change:
# gyro axis (0=X, 1=Y, 2=Z) and thresholds for that single axis.
OLD_EXERCISES = {
    "BENCH":    (1, ExerciseConfig("BENCH",    "Bench Press",     26.6,  6.6,  400,  626,  4.4)),
    "CURL":     (2, ExerciseConfig("CURL",     "Bicep Curl",      100.5, 25.0, 1000, 1500, 25.0)),
    "LATERAL":  (2, ExerciseConfig("LATERAL",  "Lateral Raise",   63.6,  15.9, 400,  1359, 10.6)),
    "OVERHEAD": (0, ExerciseConfig("OVERHEAD", "Overhead Press",  42.0,  10.5, 400,  689,  7.0)),
    "ROW":      (0, ExerciseConfig("ROW",      "Cable Row",       25.9,  6.5,  400,  952,  4.3)),
    "TRICEP":   (0, ExerciseConfig("TRICEP",   "Tricep Pushdown", 49.0,  12.2, 400,  1170, 8.2)),
}

# (label, rotation axis, angle in degrees). The first two are a quarter
# turn about a sensor axis. The rest have no special meaning.
ROTATIONS = [
    ("90 deg about X",        (1.0, 0.0, 0.0),   90.0),
    ("90 deg about Z",        (0.0, 0.0, 1.0),   90.0),
    ("77 deg about (1,2,3)",  (1.0, 2.0, 3.0),   77.0),
    ("143 deg about (-2,1,0.5)", (-2.0, 1.0, 0.5), 143.0),
    ("215 deg about (0.3,-1,2)", (0.3, -1.0, 2.0), 215.0),
]


def rotation_matrix(axis, degrees):
    """Rotation by an angle about an axis (Rodrigues' formula)."""
    x, y, z = axis
    n = math.sqrt(x * x + y * y + z * z)
    x, y, z = x / n, y / n, z / n
    c = math.cos(math.radians(degrees))
    s = math.sin(math.radians(degrees))
    t = 1 - c
    return (
        (t * x * x + c,     t * x * y - s * z, t * x * z + s * y),
        (t * x * y + s * z, t * y * y + c,     t * y * z - s * x),
        (t * x * z - s * y, t * y * z + s * x, t * z * z + c),
    )


def rotate(samples, matrix):
    """Turns every sample by the rotation, then rounds to two decimals
    the way ble_logger.py writes them."""
    r = matrix
    return [
        (round(r[0][0] * x + r[0][1] * y + r[0][2] * z, 2),
         round(r[1][0] * x + r[1][1] * y + r[1][2] * z, 2),
         round(r[2][0] * x + r[2][1] * y + r[2][2] * z, 2))
        for x, y, z in samples
    ]


def run(detector, samples):
    """Feeds a whole session to a detector. Returns the rep events."""
    events = []
    for i, (gx, gy, gz) in enumerate(samples):
        events += detector.sample(gx, gy, gz, i * SAMPLE_MS)
    return events


def run_old(key, samples):
    axis_index, cfg = OLD_EXERCISES[key]
    return run(FixedAxisDetector(cfg, axis_index), samples)


def run_new(key, samples, **options):
    detector = PrincipalAxisDetector(EXERCISES[key], **options)
    return run(detector, samples), detector


def angle_between(a, b):
    """Angle in degrees between two axes, ignoring direction."""
    dot = abs(sum(p * q for p, q in zip(a, b)))
    return math.degrees(math.acos(min(1.0, dot)))


def label(path):
    """session_CURL_20260423_175750.csv -> CURL 17:57:50"""
    parts = os.path.basename(path).replace(".csv", "").split("_")
    t = parts[-1]
    return f"{exercise_from_filename(path)} {t[0:2]}:{t[2:4]}:{t[4:6]}"


def check_counts(sessions):
    print("\n1. Rep count per logged session (logging plan: sets of 15)\n")
    print(f"  {'session':<19}{'old':>4}{'new':>5}   "
          f"{'axis found (x, y, z)':<23}{'share':>6}  {'old axis':<9}{'angle':>6}")
    for path, key, samples in sessions:
        old = run_old(key, samples)
        new, detector = run_new(key, samples)
        axis = detector.axis
        old_index = OLD_EXERCISES[key][0]
        old_axis = [1.0 if i == old_index else 0.0 for i in range(3)]
        vector = f"({axis[0]:+.2f}, {axis[1]:+.2f}, {axis[2]:+.2f})"
        print(f"  {label(path):<19}{len(old):>4}{len(new):>5}   {vector:<23}"
              f"{detector.explained() * 100:>5.0f}%  {'XYZ'[old_index]:<9}"
              f"{angle_between(axis, old_axis):>5.0f}°")
    print("\n  share: how much of the gyro signal lies along the found axis.")
    print("  angle: between the found axis and the old hard-coded one.")


def check_rotations(sessions):
    print("\n2. Same sessions, gyro samples rotated as if strapped on differently\n")
    for i, (name, _, _) in enumerate(ROTATIONS, start=1):
        print(f"  R{i}: {name}")
    header = "".join(f"{'R' + str(i):>5}" for i in range(1, len(ROTATIONS) + 1))
    print(f"\n  {'session':<19}{'':<5}{'as logged':>10}{header}")

    new_changed = 0
    old_changed = 0
    for path, key, samples in sessions:
        rotated = [rotate(samples, rotation_matrix(axis, angle))
                   for _, axis, angle in ROTATIONS]
        old = [len(run_old(key, s)) for s in [samples] + rotated]
        new = [len(run_new(key, s)[0]) for s in [samples] + rotated]
        old_changed += sum(1 for c in old[1:] if c != old[0])
        new_changed += sum(1 for c in new[1:] if c != new[0])
        print(f"  {label(path):<19}{'old':<5}{old[0]:>10}"
              + "".join(f"{c:>5}" for c in old[1:]))
        print(f"  {'':<19}{'new':<5}{new[0]:>10}"
              + "".join(f"{c:>5}" for c in new[1:]))

    total = len(sessions) * len(ROTATIONS)
    print(f"\n  Rotated runs where the count differs from the unrotated run:")
    print(f"    old: {old_changed} of {total}")
    print(f"    new: {new_changed} of {total}")


def check_held_out(sessions):
    print("\n3. Thresholds from one session, counted on the other session\n")
    by_exercise = defaultdict(list)
    for path, key, samples in sessions:
        by_exercise[key].append((path, samples))

    print(f"  {'thresholds from':<19}{'counted on':<19}{'reps':>5}")
    for key in sorted(by_exercise):
        group = by_exercise[key]
        if len(group) != 2:
            continue
        for train, test in ((group[0], group[1]), (group[1], group[0])):
            cfg, _ = derive_config(key, [train[1]])
            detector = PrincipalAxisDetector(cfg)
            count = len(run(detector, test[1]))
            print(f"  {label(train[0]):<19}{label(test[0]):<19}{count:>5}")


def check_numerics(sessions):
    print("\n4. Single precision, and bias removal switched off\n")
    try:
        import numpy
    except ImportError:
        numpy = None
        print("  (numpy not installed, single-precision run skipped)")

    print(f"  {'session':<19}{'new':>5}{'float32':>9}{'no bias removal':>17}")
    for path, key, samples in sessions:
        new, detector = run_new(key, samples)
        single = "-"
        if numpy is not None:
            events, det32 = run_new(key, samples, ft=numpy.float32)
            off = angle_between(detector.axis, det32.axis)
            single = f"{len(events)}" + ("" if off < 0.5 else f" ({off:.1f}° off)")
        no_bias, _ = run_new(key, samples, remove_bias=False)
        print(f"  {label(path):<19}{len(new):>5}{single:>9}{len(no_bias):>17}")


def check_late_start(sessions):
    print("\n5. Set started part-way through the log (seconds skipped)\n")
    skips = [0, 1, 2, 3, 4, 5, 6]
    print(f"  {'session':<19}" + "".join(f"{str(s) + ' s':>6}" for s in skips))
    for path, key, samples in sessions:
        counts = [len(run_new(key, samples[s * 1000 // SAMPLE_MS:])[0]) for s in skips]
        print(f"  {label(path):<19}" + "".join(f"{c:>6}" for c in counts))
    print("\n  A rep takes about 2 s in these logs, so the count should fall by")
    print("  about one for every 2 s skipped and never rise.")


def save_plot(sessions, out_path):
    """One rep of the first curl session: projected signal and thresholds."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    path, key, samples = next(s for s in sessions if s[1] == "CURL")
    cfg = EXERCISES[key]
    detector = PrincipalAxisDetector(cfg, record=True)
    events = run(detector, samples)

    rep = events[4]   # a rep from the middle of the set's first half
    counted_ms = rep["t_ms"]
    started_ms = counted_ms - rep["duration_ms"]
    t0, t1 = started_ms - 500, started_ms + 1900
    trace = [(t, v) for t, v in detector.trace if t0 <= t <= t1]
    seconds = [(t - t0) / 1000 for t, _ in trace]
    values = [v for _, v in trace]

    blue, grey = "#1a5fb4", "#5e5c64"
    plt.rcParams["font.family"] = "sans-serif"
    plt.rcParams["font.sans-serif"] = ["Arial", "Helvetica", "DejaVu Sans"]
    fig, ax = plt.subplots(figsize=(8, 4.2), dpi=150, facecolor="white")
    ax.set_facecolor("white")

    ax.axhline(0, color="#c0bfbc", linewidth=0.8)
    ax.plot(seconds, values, color=blue, linewidth=2.2)
    ax.axhline(cfg.thresh_high, color=grey, linewidth=1.1, linestyle="--")
    ax.axhline(cfg.thresh_low, color=grey, linewidth=1.1, linestyle=":")
    label_x = seconds[0] + 0.72 * (seconds[-1] - seconds[0])
    ax.text(label_x, cfg.thresh_high + 6,
            f"threshHigh {cfg.thresh_high:.0f} deg/s", ha="center", va="bottom",
            color=grey, fontsize=9)
    ax.text(label_x, cfg.thresh_low + 6,
            f"threshLow {cfg.thresh_low:.0f} deg/s", ha="center", va="bottom",
            color=grey, fontsize=9)

    by_time = dict(trace)
    for when, text, dy in ((started_ms, "rep starts", 26),
                           (counted_ms, "rep counted", 38)):
        x, y = (when - t0) / 1000, by_time[when]
        ax.plot([x], [y], "o", color=blue, markersize=6)
        ax.annotate(text, (x, y), xytext=(x + 0.06, y + dy), fontsize=9,
                    color="#241f31")

    ax.set_xlabel("time (s)")
    ax.set_ylabel("gyro projected onto found axis (deg/s)")
    ax.set_title("One logged bicep curl rep: projected signal and the two thresholds",
                 fontsize=11, loc="left")
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    ax.set_xlim(seconds[0], seconds[-1])
    fig.tight_layout()

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    fig.savefig(out_path, facecolor="white")
    print(f"\n  Saved {os.path.relpath(out_path)}")


def main():
    files = find_sessions()
    if not files:
        print("No session_*.csv files in data/sessions.")
        sys.exit(1)

    sessions = []
    for path in files:
        key = exercise_from_filename(path)
        if key in EXERCISES and key in OLD_EXERCISES:
            sessions.append((path, key, load_session(path)))

    print(f"\n  {len(sessions)} logged sessions from data/sessions")
    check_counts(sessions)
    check_rotations(sessions)
    check_held_out(sessions)
    check_numerics(sessions)
    check_late_start(sessions)

    if "--plot" in sys.argv:
        here = os.path.dirname(os.path.abspath(__file__))
        save_plot(sessions, os.path.join(here, "..", "docs", "projected_rep.png"))
    print()


if __name__ == "__main__":
    main()
