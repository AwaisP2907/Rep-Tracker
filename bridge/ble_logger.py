"""
ble_logger.py — BLE Rep Tracker Logger (replaces logger.py)
─────────────────────────────────────────────────────────────────────
Connects to the ESP32 over Bluetooth, captures IMU + rep data,
and saves it to a CSV file for threshold analysis with analyzer.py.

No USB cable needed — works wirelessly while you do reps.

HOW TO USE:
  1. Make sure ESP32 is powered and advertising as "RepTracker"
  2. Run: python ble_logger.py
  3. Type the exercise name when prompted (e.g. CURL, BENCH, ROW)
  4. Hold sensor still for 3 seconds when you see "Hold still..."
  5. Do your reps (2 sets of 15, then Ctrl+C between sets)
  6. Run analyzer.py on the saved CSV files

REQUIREMENTS:
  pip install bleak

OUTPUT:
  session_CURL_20260423_143022.csv  (one file per run)
─────────────────────────────────────────────────────────────────────
"""

import asyncio
import csv
import os
import sys
from datetime import datetime

try:
    from bleak import BleakClient, BleakScanner
except ImportError:
    print("ERROR: bleak not installed. Run: pip install bleak")
    sys.exit(1)

# ── BLE UUIDs (must match firmware exactly) ───────────────────────────
SERVICE_UUID  = "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
REP_UUID      = "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"
IMU_UUID      = "6E400004-B5A3-F393-E0A9-E50E24DCCA9E"
DEVICE_NAME   = "RepTracker"

# ── Globals (written from BLE callbacks, read from main loop) ─────────
csv_writer    = None
csv_file      = None
rep_count     = 0
sample_count  = 0
exercise_name = ""
session_start = None

# ─────────────────────────────────────────────────────────────────────
# BLE notification handlers
# ─────────────────────────────────────────────────────────────────────

def handle_imu(sender, data: bytearray):
    """Called for every IMU sample (~100 Hz). Parses and writes to CSV."""
    global csv_writer, sample_count, session_start

    if csv_writer is None:
        return

    raw = data.decode("utf-8", errors="ignore").strip()
    # Expected format: GX:12.3,GY:-187.4,GZ:4.1
    # Also handles: RAW:GX:12.3,GY:-187.4,GZ:4.1,T:10432

    try:
        # Strip optional RAW: prefix
        if raw.startswith("RAW:"):
            raw = raw[4:]

        parts = {}
        for chunk in raw.split(","):
            if ":" in chunk:
                k, v = chunk.split(":", 1)
                parts[k.strip()] = v.strip()

        gx = float(parts.get("GX", 0))
        gy = float(parts.get("GY", 0))
        gz = float(parts.get("GZ", 0))
        ts = int(parts.get("T", int((datetime.now() - session_start).total_seconds() * 1000)))

        csv_writer.writerow({
            "timestamp_ms": ts,
            "event_type":   "RAW",
            "gx":           f"{gx:.2f}",
            "gy":           f"{gy:.2f}",
            "gz":           f"{gz:.2f}",
            "peak":         "",
            "axis":         "",
            "duration_ms":  "",
            "rep_num":      "",
            "rep_type":     "",
            "notes":        ""
        })
        sample_count += 1

        # Print a dot every 100 samples so the user knows data is flowing
        if sample_count % 100 == 0:
            print(f"  ● {sample_count} samples captured  |  {rep_count} reps detected", end="\r")

    except Exception as e:
        # Silently skip malformed lines
        pass


def handle_rep(sender, data: bytearray):
    """Called each time a rep is detected."""
    global csv_writer, rep_count, session_start

    if csv_writer is None:
        return

    raw = data.decode("utf-8", errors="ignore").strip()
    # Expected format: REP:3,PEAK:203.4,AXIS:Y,DUR:847,TYPE:NORMAL

    try:
        parts = {}
        for chunk in raw.split(","):
            if ":" in chunk:
                k, v = chunk.split(":", 1)
                parts[k.strip()] = v.strip()

        rep_count = int(parts.get("REP", rep_count + 1))
        peak      = parts.get("PEAK", "")
        axis      = parts.get("AXIS", "")
        duration  = parts.get("DUR",  "")
        rep_type  = parts.get("TYPE", "NORMAL")
        ts        = int((datetime.now() - session_start).total_seconds() * 1000)

        csv_writer.writerow({
            "timestamp_ms": ts,
            "event_type":   "REP",
            "gx":           "",
            "gy":           "",
            "gz":           "",
            "peak":         peak,
            "axis":         axis,
            "duration_ms":  duration,
            "rep_num":      rep_count,
            "rep_type":     rep_type,
            "notes":        ""
        })

        print(f"\n  ✓ REP {rep_count} detected — peak {peak} °/s on {axis}-axis ({rep_type})")

    except Exception as e:
        pass


# ─────────────────────────────────────────────────────────────────────
# Main async flow
# ─────────────────────────────────────────────────────────────────────

async def run():
    global csv_writer, csv_file, rep_count, sample_count, exercise_name, session_start

    # ── Get exercise name ─────────────────────────────────────────────
    print("\n══════════════════════════════════════════")
    print("  BLE Rep Tracker Logger")
    print("══════════════════════════════════════════")
    exercise_name = input("  Exercise name (e.g. CURL, BENCH, ROW): ").strip().upper()
    if not exercise_name:
        exercise_name = "UNKNOWN"

    # ── Build output filename ─────────────────────────────────────────
    timestamp  = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename   = f"session_{exercise_name}_{timestamp}.csv"
    fieldnames = [
        "timestamp_ms", "event_type",
        "gx", "gy", "gz",
        "peak", "axis", "duration_ms",
        "rep_num", "rep_type", "notes"
    ]

    csv_file   = open(filename, "w", newline="")
    csv_writer = csv.DictWriter(csv_file, fieldnames=fieldnames)
    csv_writer.writeheader()

    print(f"\n  Saving to: {filename}")

    # ── Scan for ESP32 ────────────────────────────────────────────────
    print(f"\n  Scanning for '{DEVICE_NAME}'...")
    device = None
    while device is None:
        device = await BleakScanner.find_device_by_name(DEVICE_NAME, timeout=8.0)
        if device is None:
            print(f"  ⚠  Not found — is the ESP32 powered? Retrying...")

    print(f"  ✓ Found: {device.name}  [{device.address}]")

    # ── Connect and subscribe ─────────────────────────────────────────
    async with BleakClient(device) as client:
        print(f"  ✓ Connected\n")
        print("  ┌────────────────────────────────────────┐")
        print("  │  Hold the sensor COMPLETELY STILL      │")
        print("  │  for 3 seconds while it calibrates...  │")
        print("  └────────────────────────────────────────┘")

        session_start = datetime.now()
        rep_count     = 0
        sample_count  = 0

        # Subscribe to both characteristics
        await client.start_notify(IMU_UUID, handle_imu)
        await client.start_notify(REP_UUID, handle_rep)

        print("\n  Capturing data — press Ctrl+C when set is done\n")

        try:
            # Keep alive until user interrupts
            while True:
                await asyncio.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            await client.stop_notify(IMU_UUID)
            await client.stop_notify(REP_UUID)

    # ── Close and summarise ───────────────────────────────────────────
    csv_file.close()
    duration_s = (datetime.now() - session_start).total_seconds()

    print(f"\n\n══════════════════════════════════════════")
    print(f"  Session complete")
    print(f"  Exercise   : {exercise_name}")
    print(f"  Duration   : {duration_s:.0f}s")
    print(f"  Samples    : {sample_count}")
    print(f"  Reps counted: {rep_count}")
    print(f"  Saved to   : {filename}")
    print(f"══════════════════════════════════════════")
    print(f"\n  Next: python analyzer.py {filename}\n")


# ─────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        if csv_file and not csv_file.closed:
            csv_file.close()
        print("\n  Stopped.")
