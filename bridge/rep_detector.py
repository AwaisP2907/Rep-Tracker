"""
rep_detector.py: the rep detection algorithm, in Python.

This is the same algorithm as firmware/esp32_rep_tracker.ino, written so
logged sessions can be replayed through it on a computer (replay.py) and
so thresholds can be derived from the same signal the firmware sees
(analyzer.py). If you change one, change the other.

Per gyro sample (100 Hz):
  1. Bias. A slow running average of the gyro reading (time constant
     5 s) is taken as the sensor's resting offset and subtracted.
  2. Axis. Starting at the first movement of the set, the 3x3 matrix
     S = sum(w * w^T) is built up from the gyro vectors w. Its dominant
     eigenvector is the axis the wrist rotates about most. One
     power-iteration step per sample keeps the estimate current.
  3. Sign. An axis has two directions. For the first 3 s of movement the
     samples are only stored. Then the direction is chosen so that the
     faster half of the rep is positive, and the stored samples are run
     through step 4 so no rep is lost.
  4. Projection and counting. The gyro vector is projected onto the
     axis, giving one signed number: positive in one half of a rep,
     negative in the other. That signal goes through the two-threshold
     state machine with debounce.

Nothing here depends on which way the sensor is strapped on. Rotating
the sensor rotates w and the axis together, so the projection is the same.
"""

import math
from collections import namedtuple

SAMPLE_MS = 10          # firmware samples the gyro every 10 ms
BIAS_TAU_MS = 5000      # time constant of the bias average
LEARN_SAMPLES = 300     # 3 s of movement before the axis sign is fixed

ExerciseConfig = namedtuple(
    "ExerciseConfig",
    "key name thresh_high thresh_low debounce_ms grinder_ms grinder_min",
)

# Thresholds for the projected signal. Produced by analyzer.py from the
# logged sessions in data/sessions. Keep in step with EXERCISES[] in the
# firmware.
EXERCISES = {
    "BENCH":    ExerciseConfig("BENCH",    "Bench Press",     47.5, 11.9, 1100, 760, 7.9),
    "CURL":     ExerciseConfig("CURL",     "Bicep Curl",      124.6, 31.1, 1040, 990, 20.8),
    "LATERAL":  ExerciseConfig("LATERAL",  "Lateral Raise",   98.4, 24.6, 1030, 900, 16.4),
    "OVERHEAD": ExerciseConfig("OVERHEAD", "Overhead Press",  64.1, 16.0, 940, 480, 10.7),
    "ROW":      ExerciseConfig("ROW",      "Cable Row",       43.1, 10.8, 1000, 560, 7.2),
    "TRICEP":   ExerciseConfig("TRICEP",   "Tricep Pushdown", 123.5, 30.9, 1100, 1220, 20.6),
}

WAITING, IN_MOTION, COOLDOWN = 0, 1, 2
AXIS_IDLE, AXIS_LEARNING, AXIS_LOCKED = 0, 1, 2


class RepStateMachine:
    """Two-threshold (hysteresis) rep counter with debounce.

    A rep starts when the signal rises above thresh_high and is counted
    when it falls back below thresh_low. After a rep, nothing is counted
    for debounce_ms.
    """

    def __init__(self, cfg):
        self.cfg = cfg
        self.last_rep_ms = 0
        self.reset()

    def reset(self):
        self.state = WAITING
        self.count = 0
        self.peak = 0.0
        self.motion_start_ms = 0

    def step(self, val, now_ms):
        """Feed one sample. Returns a rep event dict, or None."""
        cfg = self.cfg

        if self.state == WAITING:
            if val > cfg.thresh_high:
                self.state = IN_MOTION
                self.peak = val
                self.motion_start_ms = now_ms

        elif self.state == IN_MOTION:
            if val > self.peak:
                self.peak = val

            elapsed = now_ms - self.motion_start_ms
            debounced = (now_ms - self.last_rep_ms) >= cfg.debounce_ms
            normal_done = val < cfg.thresh_low and debounced
            grinder_done = (val > cfg.grinder_min
                            and elapsed >= cfg.grinder_ms and debounced)

            if normal_done or grinder_done:
                self.count += 1
                self.last_rep_ms = now_ms
                self.state = COOLDOWN
                return {
                    "rep": self.count,
                    "peak": float(self.peak),
                    "duration_ms": elapsed,
                    "type": "GRINDER" if grinder_done else "NORMAL",
                    "t_ms": now_ms,
                }
            if (val < cfg.grinder_min and elapsed > 300
                    and self.peak < cfg.thresh_high):
                self.state = WAITING

        elif self.state == COOLDOWN:
            if (now_ms - self.last_rep_ms) >= cfg.debounce_ms:
                self.state = WAITING

        return None


class PrincipalAxisDetector:
    """Rep detector that does not care how the sensor is strapped on.

    ft is the number type used for the arithmetic. The default is Python
    float (double precision). replay.py also runs it with numpy.float32,
    which is what the ESP32 uses.
    """

    def __init__(self, cfg, ft=float, record=False, remove_bias=True):
        self.cfg = cfg
        self.ft = ft
        self.remove_bias = remove_bias
        self.machine = RepStateMachine(cfg)
        self.trace = [] if record else None   # (t_ms, projected value)

        self.bias = None
        self.bias_alpha = ft(SAMPLE_MS / (BIAS_TAU_MS + SAMPLE_MS))
        self.start_rate_sq = ft(cfg.thresh_high) * ft(cfg.thresh_high)
        self.start_set()

    def start_set(self):
        """Call when a set begins. Forgets the previous set's axis."""
        z = self.ft(0.0)
        # S is symmetric, so six numbers are enough.
        self.sxx = self.syy = self.szz = z
        self.sxy = self.sxz = self.syz = z
        self.axis = None
        self.axis_state = AXIS_IDLE
        self.learn_buf = []
        self.signal = 0.0
        self.machine.reset()

    def sample(self, gx, gy, gz, now_ms):
        """Feed one gyro sample (deg/s). Returns a list of rep events,
        usually empty. Several can arrive at once when the first 3 s of
        a set are replayed."""
        ft = self.ft
        gx, gy, gz = ft(gx), ft(gy), ft(gz)

        # 1. Bias: slow running average, subtracted from the reading.
        if self.bias is None:
            self.bias = [gx, gy, gz]
        b = self.bias
        if self.remove_bias:
            a = self.bias_alpha
            b[0] += a * (gx - b[0])
            b[1] += a * (gy - b[1])
            b[2] += a * (gz - b[2])
            wx, wy, wz = gx - b[0], gy - b[1], gz - b[2]
        else:
            wx, wy, wz = gx, gy, gz

        # 2. Axis. Nothing happens until the first movement of the set.
        if self.axis_state == AXIS_IDLE:
            mag_sq = wx * wx + wy * wy + wz * wz
            if mag_sq <= self.start_rate_sq:
                return []
            inv = ft(1.0) / ft(math.sqrt(mag_sq))
            self.axis = [wx * inv, wy * inv, wz * inv]
            self.axis_state = AXIS_LEARNING

        self.sxx += wx * wx
        self.syy += wy * wy
        self.szz += wz * wz
        self.sxy += wx * wy
        self.sxz += wx * wz
        self.syz += wy * wz

        # One power-iteration step: axis <- S * axis, normalised. S is
        # positive semi-definite, so the new axis never points against
        # the old one and the direction cannot flip by itself.
        ax, ay, az = self.axis
        nx = self.sxx * ax + self.sxy * ay + self.sxz * az
        ny = self.sxy * ax + self.syy * ay + self.syz * az
        nz = self.sxz * ax + self.syz * ay + self.szz * az
        norm_sq = nx * nx + ny * ny + nz * nz
        if norm_sq > 0:
            inv = ft(1.0) / ft(math.sqrt(norm_sq))
            self.axis = [nx * inv, ny * inv, nz * inv]

        # 3. Sign: store the first 3 s, then decide and catch up.
        if self.axis_state == AXIS_LEARNING:
            self.learn_buf.append((wx, wy, wz))
            if len(self.learn_buf) < LEARN_SAMPLES:
                return []
            return self._lock_axis(now_ms)

        # 4. Projection and counting.
        ax, ay, az = self.axis
        return self._count(wx * ax + wy * ay + wz * az, now_ms)

    def _lock_axis(self, now_ms):
        ax, ay, az = self.axis
        projected = [x * ax + y * ay + z * az for x, y, z in self.learn_buf]

        # The faster half of the rep becomes the positive direction.
        if max(-p for p in projected) > max(projected):
            self.axis = [-ax, -ay, -az]
            projected = [-p for p in projected]

        self.axis_state = AXIS_LOCKED
        self.learn_buf = []

        events = []
        first_ms = now_ms - (len(projected) - 1) * SAMPLE_MS
        for i, p in enumerate(projected):
            events += self._count(p, first_ms + i * SAMPLE_MS)
        return events

    def _count(self, value, t_ms):
        self.signal = float(value)
        if self.trace is not None:
            self.trace.append((t_ms, self.signal))
        event = self.machine.step(value, t_ms)
        if event is None:
            return []
        event["axis"] = tuple(float(a) for a in self.axis)
        return [event]

    def explained(self):
        """Share of the gyro signal's energy that lies along the axis (0-1)."""
        if self.axis is None:
            return 0.0
        ax, ay, az = self.axis
        along = (self.sxx * ax * ax + self.syy * ay * ay + self.szz * az * az
                 + 2 * (self.sxy * ax * ay + self.sxz * ax * az + self.syz * ay * az))
        total = self.sxx + self.syy + self.szz
        return float(along / total) if total > 0 else 0.0


class FixedAxisDetector:
    """The earlier detector: one hard-coded gyro axis per exercise,
    absolute value, same state machine. Kept for comparison in replay.py."""

    def __init__(self, cfg, axis_index):
        self.cfg = cfg
        self.axis_index = axis_index
        self.machine = RepStateMachine(cfg)
        self.signal = 0.0

    def start_set(self):
        self.machine.reset()

    def sample(self, gx, gy, gz, now_ms):
        self.signal = abs((gx, gy, gz)[self.axis_index])
        event = self.machine.step(self.signal, now_ms)
        if event is None:
            return []
        event["axis"] = "XYZ"[self.axis_index]
        return [event]
