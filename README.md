# Wrist Rep Tracker

A wrist-worn sensor that counts weightlifting reps in real time and streams them to a companion app over Bluetooth.

## How It Works

An ESP32 with an MPU-6050 gyroscope sits on the wrist and reads angular velocity at 100Hz. A physical button starts and ends a set. While a set is active, the firmware works out which axis the wrist is rotating about, turns the three gyro readings into one signal along that axis, and runs that signal through a small state machine to detect reps: waiting for motion, tracking a rep in progress, then a cooldown before it will count the next one.

Each detected rep is sent over Bluetooth Low Energy (Nordic UART service) as a short text message with the rep count, peak angular velocity, the axis that was found, and duration. Raw IMU data streams continuously alongside it.

Two ways to consume that stream are included:
- The `web/` app (Expo/React Native, also runs in a browser) connects directly over BLE on native, or through the Python bridge's WebSocket when running on web.
- `bridge/ble_bridge.py` relays BLE data to a WebSocket for the web build, and exposes an HTTP endpoint that sends a set's rep-peak data to OpenAI for a rough velocity-based-training (VBT) read: estimated reps in reserve, stimulus class, and a one-line coaching note. If that call fails, it falls back to a simple heuristic based on velocity loss between the first and last rep.

The other tools in `bridge/` are for logging and checking:
- `ble_logger.py` saves raw gyro sessions to `data/sessions`.
- `rep_detector.py` is the firmware's detection algorithm in Python.
- `analyzer.py` derives the per-exercise thresholds from the logged sessions.
- `replay.py` runs the logged sessions through the old and new detectors.
- `firmware_check.py` compiles the firmware's detection code on a computer and confirms it gives the same reps as the Python version.

## Finding the Axis From the Data

The first version watched one hard-coded gyro axis per exercise (X, Y or Z). That only works if the device is strapped on the way the axis table assumes. Turn it a quarter turn on the wrist and the motion shows up on a different axis.

Now the firmware does not assume an orientation. The steps, once per gyro sample:

1. **Bias.** A gyro at rest never reads exactly zero. Over a set of reps the wrist ends up where it started, so the true rotation averages out to zero and anything left in a slow running average (5 s time constant) is sensor offset. That average is subtracted.
2. **Axis.** From the first movement of the set, the firmware adds up the 3x3 matrix of gyro products (x·x, x·y, and so on). The dominant eigenvector of that matrix is the direction the gyro vector points along most, which is the axis the wrist is rotating about. One step of power iteration per sample keeps the estimate current. This costs a few dozen multiplications per sample.
3. **Sign.** An axis has two directions, and the choice decides which half of the rep comes out positive. The firmware stores the first 3 s of movement, then picks the direction that makes the faster half of the rep positive. The stored samples are then run through the counter, so reps done in those 3 s are still counted.
4. **Projection.** The gyro vector is projected onto the axis. The result is one signed number: positive during one half of the rep, negative on the way back.

If the device is strapped on differently, the gyro vector and the found axis rotate together, so the projected signal is the same.

## Counting Reps on the Projected Signal

**Schmitt-trigger-style hysteresis.** Rep detection uses two thresholds per exercise instead of one: `threshHigh` to start counting motion, and a lower `threshLow` to confirm it has ended. A single threshold would flicker in and out of "motion" state on noisy sensor data near the boundary, which would fragment one real rep into several false ones. Requiring the signal to drop well below where it started before it's considered "done" avoids that.

**Signed signal.** Only the positive half of a rep can cross `threshHigh`. The way back is negative, so it is not counted as a second rep.

**Debounce.** After a rep is counted, a `debounceMs` cooldown blocks new reps from being counted for a short window. This absorbs the small secondary wobble that follows a real rep (hand settling, cable rebound) instead of registering it as a second one. It is set to half the rep period measured in the logs.

![One logged bicep curl rep: the projected signal with the two thresholds](docs/projected_rep.png)

The thresholds are still per exercise. `analyzer.py` derives them from logged sessions with the same rules for every exercise: `threshHigh` is half the median rep peak of the projected signal, `threshLow` is a quarter of that, and the debounce is half the rep period.

## How It Was Checked

The hardware was not available to re-test on the wrist. **The new detector was validated by replaying recorded sessions and has not yet been re-run on the wrist.**

The recordings are twelve raw gyro logs in `data/sessions`, two for each of six exercises, from 23 April 2026. The logging plan was sets of 15 reps. The logs hold no hand count, so 15 is what was planned, not a number measured from the recording.

`replay.py` runs every log through the old fixed-axis detector and the new one. Full output is in `docs/replay_results.txt`.

**Rep counts.**

| Session | Old | New | Angle between found axis and old axis |
|---|---|---|---|
| Bench press 1 | 41 | 14 | 83° |
| Bench press 2 | 47 | 15 | 89° |
| Bicep curl 1 | 17 | 15 | 8° |
| Bicep curl 2 | 16 | 15 | 5° |
| Lateral raise 1 | 30 | 15 | 13° |
| Lateral raise 2 | 30 | 15 | 22° |
| Overhead press 1 | 33 | 15 | 11° |
| Overhead press 2 | 32 | 16 | 14° |
| Cable row 1 | 41 | 14 | 17° |
| Cable row 2 | 43 | 15 | 16° |
| Tricep pushdown 1 | 30 | 15 | 2° |
| Tricep pushdown 2 | 30 | 15 | 5° |

The old detector took the absolute value of one axis, so on most exercises both halves of a rep crossed the threshold and each rep was counted twice or more. For five exercises the axis found from the data is within 22° of the hard-coded one. For bench press it is close to 90° away: the old table watched Y, and the rotation in these logs is about X.

**Rotated copies.** This is the check for strapping the device on differently. Every gyro sample in a log is turned by the same fixed 3-D rotation, which is what the sensor would have reported in that orientation, and the log is replayed. Five rotations were applied to each of the twelve logs, giving 60 rotated runs. The new detector's count was the same as the unrotated count in all 60. The old detector's count changed in 38 of 60.

**Other checks.**
- Thresholds derived from one session of an exercise were used to count the other session. The counts were the same as in the table.
- Running the detector in single precision, as on the ESP32, gave the same counts.
- With bias removal switched off, one session changed by one rep. Several logs carry a resting offset of up to about 30 deg/s.
- `firmware_check.py` compiles `firmware/esp32_rep_tracker.ino` for a computer, with stand-ins for the sensor and Bluetooth libraries, and feeds it the same logs and rotated copies. It sent the same rep messages as the Python detector in all 72 runs (`docs/firmware_check_results.txt`).
- The firmware compiles for ESP32 with arduino-cli (ESP32 Arduino core 3.3.7).

## Running the Checks

```
cd bridge
python analyzer.py          # thresholds from the logs in data/sessions
python replay.py --plot     # old vs new, rotated copies, other checks
python firmware_check.py    # firmware vs Python (needs g++ or clang++)
```

`replay.py` and `analyzer.py` need only Python. The plot needs matplotlib, and the single-precision check needs numpy.

## Building the Firmware

`firmware/esp32_rep_tracker.ino` builds with the ESP32 Arduino core 3.x. Core 4.0 replaced the Bluetooth library this sketch uses (`BLEDevice.h`), so it does not build there until the Bluetooth code is moved to the new API.

## Known Limitations

- The new detector has only been replayed on recordings. It has not been run on the wrist.
- The recordings are one person, one day, and one way of wearing the device. Rotating the data covers a different orientation. It does not cover a strap that slips during a set, a different position on the arm, or a different person's tempo.
- The thresholds were derived from the same twelve logs they are checked on. Swapping the two sessions of each exercise gave the same counts, but that is still the same day and the same person.
- Bench press, overhead press and cable row barely rotate the wrist, and in these logs the projected signal has two bumps per rep. The detector counts once per rep only because the debounce skips the second bump. Cable row is the weakest: when the same logs were replayed starting 1 to 6 s in, its count went up as well as down (between 12 and 17) where it should only have fallen. One overhead press log also rose by one in that check. Curl, lateral raise and tricep pushdown gave 15 on all six logs.
- The debounce is half the rep time in the logs (about 1 s). Reps done more than twice as fast as the logged ones would be missed.
- The axis direction is fixed after the first 3 s of movement, so the first rep or two show up on the app a few seconds late.
- Threshold values are still tuned per exercise from logged sessions. A new exercise needs a logging pass with `ble_logger.py` and `analyzer.py` before it will count reliably.
- Only the gyroscope is used. Exercises where the wrist moves in a straight line without turning give a weak signal.
- The bridge and app were updated for the new rep message (the axis is now a vector `x/y/z` instead of a letter) and the new projected value in the IMU stream. Those changes were checked by parsing sample messages, not by running the app against the device.
- Exercise selection happens on the firmware side, not from the app. The app doesn't yet send exercise choice back to the ESP32.
- BLE range and reconnects are basic: if the connection drops mid-set, the set ends and the count resets.
- The VBT analysis (stimulus class, RIR, coaching note) is a rough estimate from a single OpenAI call, with a simple heuristic fallback if that call fails. It's not a substitute for measured bar velocity.
- The web build depends on the Python bridge running locally. Without it, there's no data to show.

## Demo

Photos and a demo video are on my portfolio: [awais-patel.vercel.app](https://awais-patel.vercel.app)
