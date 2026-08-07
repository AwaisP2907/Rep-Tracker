# Wrist Rep Tracker

A wrist-worn sensor that counts weightlifting reps in real time and streams them to a companion app over Bluetooth.

## How It Works

An ESP32 with an MPU-6050 gyroscope sits on the wrist and reads angular velocity at 100Hz. A physical button starts and ends a set. While a set is active, the firmware watches one axis of gyro data (chosen per exercise) and runs it through a small state machine to detect reps: waiting for motion, tracking a rep in progress, then a cooldown before it will count the next one.

Each detected rep is sent over Bluetooth Low Energy (Nordic UART service) as a short text message with the rep count, peak angular velocity, axis, and duration. Raw IMU data streams continuously alongside it.

Two ways to consume that stream are included:
- The `web/` app (Expo/React Native, also runs in a browser) connects directly over BLE on native, or through the Python bridge's WebSocket when running on web.
- `bridge/ble_bridge.py` relays BLE data to a WebSocket for the web build, and exposes an HTTP endpoint that sends a set's rep-peak data to OpenAI for a rough velocity-based-training (VBT) read: estimated reps in reserve, stimulus class, and a one-line coaching note. If that call fails, it falls back to a simple heuristic based on velocity loss between the first and last rep.

`bridge/ble_logger.py` and `bridge/analyzer.py` are separate tools used to log raw sessions per exercise and derive the threshold constants that get pasted back into the firmware.

## Hardware / Sensing

**Schmitt-trigger-style hysteresis.** Rep detection uses two thresholds per exercise instead of one: `threshHigh` to start counting motion, and a lower `threshLow` to confirm it has ended. A single threshold would flicker in and out of "motion" state on noisy sensor data near the boundary, which would fragment one real rep into several false ones. Requiring the signal to drop well below where it started before it's considered "done" avoids that.

**Debounce.** After a rep is counted, a `debounceMs` cooldown blocks new reps from being counted for a short window. This absorbs the small secondary wobble that follows a real rep (hand settling, cable rebound) instead of registering it as a second one.

Together these two mechanisms are what keep the rep count from double-counting or fragmenting on jittery motion, at the cost of some tuning per exercise.

## Known Limitations

- Threshold values are tuned per exercise from logged sessions, not derived automatically. A new exercise needs a logging pass with `ble_logger.py` and `analyzer.py` before it will count reliably.
- Only one gyro axis is watched per exercise. Reps that move mostly off-axis (bad form, or an exercise that doesn't fit the axis assumption) will undercount.
- Exercise selection happens on the firmware side, not from the app. The app doesn't yet send exercise choice back to the ESP32.
- BLE range and reconnects are basic: if the connection drops mid-set, the set ends and the count resets.
- The VBT analysis (stimulus class, RIR, coaching note) is a rough estimate from a single OpenAI call, with a simple heuristic fallback if that call fails. It's not a substitute for measured bar velocity.
- The web build depends on the Python bridge running locally. Without it, there's no data to show.

## Demo

Photos and a demo video are on my portfolio: [awais-patel.vercel.app](https://awais-patel.vercel.app)
