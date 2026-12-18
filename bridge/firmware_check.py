"""
firmware_check.py: confirm the firmware and the Python detector agree.

replay.py tests rep_detector.py, not the firmware itself. This script
closes that gap. It compiles firmware/esp32_rep_tracker.ino for this
computer (with stand-ins for the Arduino, Wire and BLE libraries, see
firmware_check/), feeds it every logged session, and compares the BLE
rep messages it sends with the ones rep_detector.py produces from the
same samples: rep number, peak, axis, duration and type.

It needs a C++ compiler (g++ or clang++). This is a check of the
detection logic only. It says nothing about the sensor, timing or
Bluetooth on the real device.

HOW TO USE:
  python firmware_check.py               g++ or clang++ on this computer
  python firmware_check.py --wsl Ubuntu  g++ inside a WSL distribution
"""

import os
import shutil
import subprocess
import sys

from analyzer import exercise_from_filename, find_sessions, load_session
from rep_detector import EXERCISES, PrincipalAxisDetector
from replay import ROTATIONS, label, rotate, rotation_matrix, run

REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
HARNESS = "bridge/firmware_check/harness.cpp"
STUBS = "bridge/firmware_check/stubs"
BINARY = "bridge/firmware_check/build/harness"

# Order of EXERCISES[] in the firmware.
FIRMWARE_ORDER = ["BENCH", "CURL", "LATERAL", "OVERHEAD", "ROW", "TRICEP"]


def find_compiler():
    """Returns (compile command, prefix for running the result)."""
    if "--wsl" in sys.argv:
        distro = sys.argv[sys.argv.index("--wsl") + 1]
        prefix = ["wsl", "-d", distro, "--"]
        return prefix + ["g++"], prefix
    for name in ("g++", "clang++"):
        if shutil.which(name):
            return [name], []
    return None, None


def build(compiler):
    os.makedirs(os.path.join(REPO, os.path.dirname(BINARY)), exist_ok=True)
    command = compiler + ["-O1", "-Wall", "-I", STUBS, "-o", BINARY, HARNESS]
    result = subprocess.run(command, cwd=REPO, capture_output=True)
    built = os.path.exists(os.path.join(REPO, BINARY)) or \
        os.path.exists(os.path.join(REPO, BINARY + ".exe"))
    if result.returncode != 0 or not built:
        print(result.stderr.decode(errors="replace"))
        sys.exit("Could not compile the firmware for this computer.")


def firmware_messages(prefix, key, samples):
    """Rep messages the firmware code sends for one session."""
    text = "".join(f"{x:.2f} {y:.2f} {z:.2f}\n" for x, y, z in samples)
    result = subprocess.run(
        prefix + ["./" + BINARY, str(FIRMWARE_ORDER.index(key))],
        cwd=REPO, input=text.encode(), capture_output=True)
    lines = result.stdout.decode(errors="replace").splitlines()
    return [line.strip() for line in lines if line.startswith("REP:")]


def python_messages(key, samples, ft):
    """The same messages, built from rep_detector.py's events."""
    events = run(PrincipalAxisDetector(EXERCISES[key], ft=ft), samples)
    out = []
    for e in events:
        ax, ay, az = e["axis"]
        out.append(f"REP:{e['rep']},PEAK:{e['peak']:.1f},"
                   f"AXIS:{ax:.2f}/{ay:.2f}/{az:.2f},"
                   f"DUR:{e['duration_ms']},TYPE:{e['type']}")
    return out


def parse(message):
    fields = dict(pair.split(":", 1) for pair in message.split(","))
    return (int(fields["REP"]), float(fields["PEAK"]),
            [float(v) for v in fields["AXIS"].split("/")],
            int(fields["DUR"]), fields["TYPE"])


def same(a, b):
    """True if two messages agree. Peak and axis may differ by one unit
    in the last printed digit (rounding at the edge)."""
    if a == b:
        return True
    ra, rb = parse(a), parse(b)
    return (ra[0] == rb[0] and ra[3] == rb[3] and ra[4] == rb[4]
            and abs(ra[1] - rb[1]) < 0.11
            and all(abs(p - q) < 0.011 for p, q in zip(ra[2], rb[2])))


def main():
    compiler, prefix = find_compiler()
    if compiler is None:
        sys.exit("No C++ compiler found (g++ or clang++). See --wsl in the header.")

    try:
        import numpy
        ft, precision = numpy.float32, "single precision"
    except ImportError:
        ft, precision = float, "double precision (numpy not installed)"

    build(compiler)
    print(f"\n  Firmware compiled for this computer. Python side: {precision}.\n")
    print(f"  {'session':<19}{'runs':>5}{'reps (as logged)':>18}{'messages':>10}  result")

    all_ok = True
    for path in find_sessions():
        key = exercise_from_filename(path)
        if key not in EXERCISES:
            continue
        samples = load_session(path)
        variants = [samples] + [rotate(samples, rotation_matrix(axis, angle))
                                for _, axis, angle in ROTATIONS]
        messages = 0
        ok = True
        reps = 0
        for i, variant in enumerate(variants):
            fw = firmware_messages(prefix, key, variant)
            py = python_messages(key, variant, ft)
            if i == 0:
                reps = len(fw)
            messages += len(fw)
            if len(fw) != len(py) or not all(same(a, b) for a, b in zip(fw, py)):
                ok = False
                print(f"    mismatch in variant {i}:")
                for a, b in zip(fw, py):
                    if not same(a, b):
                        print(f"      firmware {a}\n      python   {b}")
        all_ok = all_ok and ok
        print(f"  {label(path):<19}{len(variants):>5}{reps:>18}{messages:>10}  "
              f"{'identical' if ok else 'DIFFERENT'}")

    print("\n  runs: the session as logged plus the rotated copies from replay.py.")
    print("  " + ("Firmware and Python gave the same rep messages in every run."
                  if all_ok else "Firmware and Python DISAGREE. See above."))
    print()
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
