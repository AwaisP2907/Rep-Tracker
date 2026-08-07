#!/usr/bin/env python3
# ==========================================================
# RepTracker BLE -> WebSocket bridge  +  VBT analysis HTTP API
#
# DEMO STARTUP SEQUENCE
#   1. Copy .env.example -> .env and fill in OPENAI_API_KEY
#   2. pip install -r requirements.txt
#   3. Power on ESP32
#   4. python ble_bridge.py
#   5. npx expo start --web --clear
#   6. Open http://localhost:8081
#
# Endpoints
#   ws://127.0.0.1:9765        — BLE relay (existing)
#   POST http://127.0.0.1:9766/analyze_set — VBT analysis
#
# Tested with:
#   bleak      3.0.1
#   websockets 16.0
#   aiohttp    3.9+
#   openai     1.0+
#   Python     3.11+
# ==========================================================

import asyncio
import json
import os
import sys

from dotenv import load_dotenv
load_dotenv()

from aiohttp import web
from openai import AsyncOpenAI
from websockets import serve as ws_serve
from bleak import BleakClient, BleakScanner

# ── Validate API key at startup, not at request time ─────────────────
OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
if not OPENAI_API_KEY:
    print("[BRIDGE] ERROR: OPENAI_API_KEY is not set.")
    print("         Copy .env.example -> .env and add your key.")
    sys.exit(1)

openai_client = AsyncOpenAI(api_key=OPENAI_API_KEY)

# ── BLE constants ────────────────────────────────────────────────────
DEVICE_NAME   = "RepTracker"
SERVICE_UUID  = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
REP_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
IMU_CHAR_UUID = "6e400004-b5a3-f393-e0a9-e50e24dcca9e"

# ── Server constants ─────────────────────────────────────────────────
WS_HOST     = "127.0.0.1"
WS_PORT     = 9765
HTTP_HOST   = "127.0.0.1"
HTTP_PORT   = 9766
RETRY_DELAY = 5  # seconds between BLE reconnect attempts

# ── Exercise name lookup (mirrors exercises.ts) ───────────────────────
EXERCISE_NAMES: dict[str, str] = {
    "CURL":    "Bicep Curl",
    "BENCH":   "Bench Press",
    "ROW":     "Cable Row",
    "LATERAL": "Lateral Raise",
    "TRICEP":  "Tricep Pushdown",
    "PRESS":   "Overhead Press",
    "SQUAT":   "Squat",
}

# ── Shared state ─────────────────────────────────────────────────────
ws_clients:    set  = set()
ble_connected: bool = False

VALID_STIMULUS_CLASSES = {"strength", "hypertrophy", "endurance", "failure"}

VBT_SYSTEM_PROMPT = """\
You are a sports scientist analyzing resistance-training set data for velocity-based training (VBT).

The input is a list of per-rep peak angular velocities (°/s) measured by an inertial sensor attached to \
the implement, representing the fastest point of each concentric phase. Higher = faster/more powerful.

Compute velocity loss as: ((rep1_peak - final_rep_peak) / rep1_peak) * 100

Classify using these thresholds:
  < 10%   -> stimulus_class: "strength",    RIR: 3+, power-dominant set
  10–20%  -> stimulus_class: "hypertrophy", RIR: 2–3, developing fatigue
  20–30%  -> stimulus_class: "hypertrophy", RIR: 1–2, sweet spot for hypertrophy
  > 30%   -> stimulus_class: "failure",     RIR: 0–1, approaching or at failure

Use "endurance" only when rep count > 15 AND velocity_loss < 20% (metabolic conditioning).

Use exercise type and load (when provided) to refine the coaching_note. Keep it to 1–2 sentences, actionable.

Respond ONLY with valid JSON matching exactly:
{"estimated_rir": <int>, "stimulus_class": <str>, "velocity_loss_pct": <float>, "coaching_note": <str>}
"""


def _heuristic_analysis(rep_peaks: list[float]) -> dict:
    """Fallback when OpenAI call fails or returns bad JSON.

    A demo should not just break because an API call failed. This applies
    the same velocity-loss thresholds the OpenAI prompt uses, computed
    directly from the first and last rep peak instead of a model call.
    """
    loss = ((rep_peaks[0] - rep_peaks[-1]) / rep_peaks[0] * 100) if rep_peaks[0] > 0 else 0.0
    if loss < 10:
        cls, rir = "strength", 4
    elif loss < 20:
        cls, rir = "hypertrophy", 2
    elif loss < 30:
        cls, rir = "hypertrophy", 1
    else:
        cls, rir = "failure", 0
    return {
        "estimated_rir":    rir,
        "stimulus_class":   cls,
        "velocity_loss_pct": round(loss, 1),
        "coaching_note":    "Analysis unavailable. Heuristic applied.",
    }


async def call_openai(exercise_key: str, weight_kg: float | None, rep_peaks: list[float]) -> dict:
    name      = EXERCISE_NAMES.get(exercise_key.upper(), exercise_key)
    load_str  = f"{weight_kg} kg" if weight_kg is not None else "not provided"
    peaks_str = ", ".join(f"{p:.1f}" for p in rep_peaks)

    user_msg = (
        f"Exercise: {name}\n"
        f"Load: {load_str}\n"
        f"Rep peak velocities (°/s): [{peaks_str}]\n"
        f"Rep count: {len(rep_peaks)}\n\n"
        f"Classify this set."
    )

    try:
        completion = await openai_client.chat.completions.create(
            model="gpt-4o-mini",
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": VBT_SYSTEM_PROMPT},
                {"role": "user",   "content": user_msg},
            ],
            max_tokens=256,
            temperature=0.2,
        )
        raw = completion.choices[0].message.content or ""
        result = json.loads(raw)

        # Validate required shape
        assert isinstance(result.get("estimated_rir"), int), "estimated_rir must be int"
        assert result.get("stimulus_class") in VALID_STIMULUS_CLASSES, "bad stimulus_class"
        assert isinstance(result.get("velocity_loss_pct"), (int, float)), "velocity_loss_pct must be number"
        assert isinstance(result.get("coaching_note"), str) and result["coaching_note"], "coaching_note empty"

        return {
            "estimated_rir":    int(result["estimated_rir"]),
            "stimulus_class":   result["stimulus_class"],
            "velocity_loss_pct": round(float(result["velocity_loss_pct"]), 1),
            "coaching_note":    result["coaching_note"],
        }

    except Exception as exc:
        print(f"[VBT] OpenAI call failed ({exc!r}) — using heuristic fallback")
        return _heuristic_analysis(rep_peaks)


# ── CORS middleware ───────────────────────────────────────────────────
@web.middleware
async def cors_middleware(request: web.Request, handler):
    if request.method == "OPTIONS":
        return web.Response(headers={
            "Access-Control-Allow-Origin":  "*",
            "Access-Control-Allow-Methods": "POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
        })
    response = await handler(request)
    response.headers["Access-Control-Allow-Origin"] = "*"
    return response


# ── POST /analyze_set ─────────────────────────────────────────────────
async def handle_analyze_set(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        return web.json_response({"error": "invalid JSON body"}, status=400)

    exercise_key: str        = body.get("exercise_key", "")
    weight_kg:    float|None = body.get("weight_kg")
    rep_peaks:    list       = body.get("rep_peaks", [])

    if not isinstance(rep_peaks, list) or len(rep_peaks) < 2:
        return web.json_response(
            {"error": "rep_peaks must be an array with at least 2 values"},
            status=400,
        )

    peaks = [float(p) for p in rep_peaks]
    result = await call_openai(exercise_key, weight_kg, peaks)
    print(f"[VBT] {exercise_key} {weight_kg}kg  peaks={peaks}  -> {result}")
    return web.json_response(result)


# ── Message parser ───────────────────────────────────────────────────
def parse_message(raw: str) -> dict | None:
    """
    Parse raw ESP32 firmware strings into JSON-serialisable dicts.

    REP:1,PEAK:94.2,AXIS:Y,DUR:850,TYPE:NORMAL
    GX:12.3,GY:-187.4,GZ:4.1
    STATUS:Ready,EX:Bicep Curl
    """
    raw = raw.strip()
    if not raw:
        return None

    fields: dict[str, str] = {}
    for pair in raw.split(","):
        if ":" in pair:
            k, _, v = pair.partition(":")
            fields[k.strip()] = v.strip()

    if "REP" in fields:
        return {
            "type":     "rep",
            "count":    int(fields.get("REP", "0")),
            "peak":     float(fields.get("PEAK", fields.get("PK", "0"))),
            "axis":     fields.get("AXIS", "Y"),
            "duration": int(fields.get("DUR", "0")),
            "repType":  fields.get("TYPE", "NORMAL"),
        }

    if "GX" in fields:
        return {
            "type": "imu",
            "gx":   float(fields.get("GX", "0")),
            "gy":   float(fields.get("GY", "0")),
            "gz":   float(fields.get("GZ", "0")),
        }

    if "STATUS" in fields:
        msg: dict = {
            "type":    "status",
            "message": fields.get("STATUS", ""),
        }
        if "REPS" in fields:
            try:
                msg["reps"] = int(fields["REPS"])
            except ValueError:
                pass
        return msg

    return None


# ── WebSocket broadcast ──────────────────────────────────────────────
async def broadcast(msg: dict) -> None:
    if not ws_clients:
        return
    text = json.dumps(msg)
    await asyncio.gather(
        *[client.send(text) for client in ws_clients.copy()],
        return_exceptions=True,
    )


# ── BLE notification callback factory ───────────────────────────────
def make_handler(char_name: str, loop: asyncio.AbstractEventLoop):
    def handler(_sender, data: bytearray) -> None:
        raw = data.decode("utf-8", errors="replace").strip()
        msg = parse_message(raw)
        if msg:
            asyncio.run_coroutine_threadsafe(broadcast(msg), loop)
        else:
            print(f"[BLE/{char_name}] Unrecognised: {raw!r}")
    return handler


# ── WebSocket connection handler ─────────────────────────────────────
async def ws_handler(websocket) -> None:
    ws_clients.add(websocket)
    addr = websocket.remote_address
    print(f"[WS]  Browser connected    {addr}")

    init_msg = "BLE client connected" if ble_connected else "BLE client disconnected"
    try:
        await websocket.send(json.dumps({"type": "status", "message": init_msg}))
    except Exception:
        pass

    try:
        await websocket.wait_closed()
    finally:
        ws_clients.discard(websocket)
        print(f"[WS]  Browser disconnected {addr}")


# ── BLE connection loop ──────────────────────────────────────────────
async def ble_loop() -> None:
    global ble_connected
    loop = asyncio.get_running_loop()

    while True:
        print(f"[BLE] Scanning for '{DEVICE_NAME}'…")
        try:
            device = await BleakScanner.find_device_by_name(
                DEVICE_NAME, timeout=10.0
            )
        except Exception as exc:
            print(f"[BLE] Scan error: {exc}. Retrying in {RETRY_DELAY}s…")
            await asyncio.sleep(RETRY_DELAY)
            continue

        if device is None:
            print(f"[BLE] '{DEVICE_NAME}' not found — is the ESP32 on?")
            print(f"[BLE] Retrying in {RETRY_DELAY}s…")
            await asyncio.sleep(RETRY_DELAY)
            continue

        print(f"[BLE] Found {device.name} ({device.address}) — connecting…")

        try:
            async with BleakClient(device) as client:
                await client.start_notify(REP_CHAR_UUID, make_handler("REP", loop))
                await client.start_notify(IMU_CHAR_UUID, make_handler("IMU", loop))

                ble_connected = True
                await broadcast({"type": "status", "message": "BLE client connected"})
                print(f"[BLE] Connected and streaming.")
                print(f"      Press Ctrl+C to stop.\n")

                while client.is_connected:
                    await asyncio.sleep(1.0)

                ble_connected = False
                await broadcast({"type": "status", "message": "BLE client disconnected"})
                print("[BLE] Device disconnected.")

        except Exception as exc:
            ble_connected = False
            print(f"[BLE] Connection error: {exc}")

        print(f"[BLE] Retrying in {RETRY_DELAY}s…\n")
        await asyncio.sleep(RETRY_DELAY)


# ── Entry point ──────────────────────────────────────────────────────
async def main() -> None:
    print("=" * 52)
    print("  RepTracker BLE bridge  +  VBT API")
    print(f"  WebSocket -> ws://{WS_HOST}:{WS_PORT}")
    print(f"  HTTP      -> http://{HTTP_HOST}:{HTTP_PORT}/analyze_set")
    print("=" * 52)

    # Start aiohttp HTTP server
    http_app = web.Application(middlewares=[cors_middleware])
    http_app.router.add_post("/analyze_set", handle_analyze_set)
    http_app.router.add_options("/analyze_set", handle_analyze_set)

    runner = web.AppRunner(http_app)
    await runner.setup()
    site = web.TCPSite(runner, HTTP_HOST, HTTP_PORT)
    await site.start()
    print(f"[HTTP] Listening on http://{HTTP_HOST}:{HTTP_PORT}\n")

    # Start WebSocket server + BLE loop
    async with ws_serve(ws_handler, WS_HOST, WS_PORT):
        print(f"[WS]  Listening on ws://{WS_HOST}:{WS_PORT}\n")
        try:
            await ble_loop()
        finally:
            await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[BRIDGE] Stopped.")
        sys.exit(0)
