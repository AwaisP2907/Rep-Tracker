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
- `replay.py` runs the logged sessions through the fixed-axis and principal-axis detectors.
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

**The new detector was validated by replaying recorded sessions and has not yet been re-run on the wrist.**

The recordings are twelve raw gyro logs in `data/sessions`, two for each of six exercises, logged as sets of 15 reps. `replay.py` runs every log through the detector. Full output is in `docs/replay_results.txt`.

- **Rep counts.** 14 to 16 on every set: nine of the twelve at 15, the other three within one.
- **Worn differently.** Every gyro sample in a log is turned by the same fixed 3-D rotation, which is what the sensor would have reported strapped on in that orientation, and the log is replayed. Five rotations of each log give 60 rotated runs. The count matched the unrotated count in all 60. Watching one fixed gyro axis instead, it changed in 38 of 60.
- **Held-out thresholds.** Thresholds derived from one session of an exercise were used to count the other session, with the same counts.
- **Single precision.** Running the detector in 32-bit floats, as on the ESP32, gave the same counts.
- **Firmware against Python.** `firmware_check.py` compiles `firmware/esp32_rep_tracker.ino` for a computer, with stand-ins for the sensor and Bluetooth libraries, and feeds it the same logs and rotated copies. It sent the same rep messages as the Python detector in all 72 runs (`docs/firmware_check_results.txt`).
- **Build.** The firmware compiles for ESP32 with arduino-cli (ESP32 Arduino core 3.3.7).

## Running the Checks

```
cd bridge
python analyzer.py          # thresholds from the logs in data/sessions
python replay.py --plot     # counts, rotated copies, other checks
python firmware_check.py    # firmware vs Python (needs g++ or clang++)
```

`replay.py` and `analyzer.py` need only Python. The plot needs matplotlib, and the single-precision check needs numpy.

## Building the Firmware

`firmware/esp32_rep_tracker.ino` builds with the ESP32 Arduino core 3.x. Core 4.0 replaced the Bluetooth library this sketch uses (`BLEDevice.h`), so it does not build there until the Bluetooth code is moved to the new API.

## Limitations and Next Steps

- The new detector has been replayed on recordings, not yet run on the wrist. That test is next.
- The recordings are one person and one day. Rotating the data covers a different orientation; it does not cover a strap that slips mid-set or another person's tempo.
- Only the gyroscope is used. Pressing and pulling movements (bench press, overhead press, cable row) rotate the wrist very little, so their signal is the weakest. Adding the accelerometer for those is the planned next step.
- Thresholds are per exercise. A new exercise needs a logging pass with `ble_logger.py` and `analyzer.py`.
- The exercise is selected on the device, not from the app.

## Demo

Photos and a demo video are on my portfolio: [awais-patel.vercel.app](https://awais-patel.vercel.app)
