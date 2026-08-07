/**
 * useBluetooth — web platform override.
 *
 * Connects to the Python BLE bridge at ws://localhost:9765.
 * The bridge receives BLE notifications from the ESP32 and forwards them
 * as parsed JSON. This hook deserialises those messages and drives state.
 *
 * Architecture:
 *   ESP32 → BLE → ble_bridge.py → WebSocket → this hook → React state
 *
 * No mock data. axisBuffer is only populated from real IMU messages.
 * If the bridge isn't running the graph shows nothing — that is correct.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RepEvent, StreamFrame } from '../lib/protocol';

// ── Public types (must match useBluetooth.ts exactly) ───────────────
export type ConnectionStatus =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'lost';

export interface BluetoothState {
  status:        ConnectionStatus;
  repCount:      number;
  peakVel:       number;
  avgRange:      number;
  repPeaks:      number[];   // all peaks for the current set, reset on resetSet()
  axisBuffer:    number[];
  lastRep:       RepEvent | null;
  statusMessage: string;
  connect:       () => void;
  disconnect:    () => void;
  sendExercise:  (key: string) => void;
  resetSet:      () => void;
}

// ── Constants ────────────────────────────────────────────────────────
const WS_URL          = 'ws://localhost:9765';
const IMU_BUFFER_SIZE = 100;  // samples kept (~1s at 100Hz)
const PEAK_WINDOW     = 5;    // last N peaks to smooth avgRange display
// A rep event already in flight over the network when a new set starts
// can arrive just after resetSet() and get counted against the wrong set.
// Ignoring rep events for this window closes that gap.
const SET_START_GUARD = 2000;

// ── Hook ─────────────────────────────────────────────────────────────
export function useBluetooth(
  _onRepConfirmed?: (rep: RepEvent) => void,
  _onStream?:       (frame: StreamFrame) => void,
): BluetoothState {
  const wsRef        = useRef<WebSocket | null>(null);
  const allSetPeaks  = useRef<number[]>([]);  // full set, never trimmed
  const setStartedAt = useRef<number>(0);

  const [status,        setStatus]        = useState<ConnectionStatus>('disconnected');
  const [repCount,      setRepCount]      = useState(0);
  const [peakVel,       setPeakVel]       = useState(0);
  const [avgRange,      setAvgRange]      = useState(0);
  const [repPeaks,      setRepPeaks]      = useState<number[]>([]);
  const [axisBuffer,    setAxisBuffer]    = useState<number[]>([]);
  const [lastRep,       setLastRep]       = useState<RepEvent | null>(null);
  const [statusMessage, setStatusMessage] = useState('');

  // ── Shared state reset ────────────────────────────────────────────
  function clearSessionState() {
    setRepCount(0);
    setPeakVel(0);
    setAvgRange(0);
    setRepPeaks([]);
    setAxisBuffer([]);
    setLastRep(null);
    allSetPeaks.current = [];
  }

  // ── REP handler ───────────────────────────────────────────────────
  function handleRep(msg: {
    count: number; peak: number; axis: string; duration: number; repType: string;
  }) {
    if (Date.now() - setStartedAt.current < SET_START_GUARD) return;

    setRepCount(msg.count);
    setPeakVel(msg.peak);

    allSetPeaks.current = [...allSetPeaks.current, msg.peak];
    setRepPeaks([...allSetPeaks.current]);
    // avgRange smoothed over last PEAK_WINDOW reps for display
    const window = allSetPeaks.current.slice(-PEAK_WINDOW);
    const avg    = window.reduce((a, b) => a + b, 0) / window.length;
    setAvgRange(Math.round(avg * 10) / 10);

    const repEvent: RepEvent = { rep: msg.count, pk: msg.peak, axis: msg.axis };
    setLastRep(repEvent);
    _onRepConfirmed?.(repEvent);
  }

  // ── IMU handler ───────────────────────────────────────────────────
  function handleImu(msg: { gx: number; gy: number; gz: number }) {
    setAxisBuffer(prev => {
      const next = [...prev, msg.gz];
      return next.length > IMU_BUFFER_SIZE
        ? next.slice(next.length - IMU_BUFFER_SIZE)
        : next;
    });
    _onStream?.({ gx: msg.gx, gy: msg.gy, gz: msg.gz });
  }

  // ── Tear down a WebSocket cleanly ─────────────────────────────────
  // Nulls out all handlers BEFORE closing so onclose doesn't fire
  // spuriously when we intentionally replace the connection.
  function teardownWS(ws: WebSocket) {
    ws.onopen    = null;
    ws.onmessage = null;
    ws.onclose   = null;
    ws.onerror   = null;
    ws.close();
  }

  // ── WebSocket connect ─────────────────────────────────────────────
  const connect = useCallback(() => {
    if (wsRef.current) {
      teardownWS(wsRef.current);
      wsRef.current = null;
    }

    setStatus('connecting');
    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    // Give the bridge 3 seconds to accept — revert to disconnected if unavailable
    const fallbackTimer = setTimeout(() => {
      if (ws.readyState !== WebSocket.OPEN) {
        teardownWS(ws);
        if (wsRef.current === ws) wsRef.current = null;
        setStatus('disconnected');
      }
    }, 3000);

    ws.onopen = () => {
      clearTimeout(fallbackTimer);
      clearSessionState();
      setStatus('connecting'); // stay connecting until ESP32 confirms
      console.log('[WS] Bridge open at', WS_URL, '— waiting for ESP32…');
    };

    ws.onmessage = (event: MessageEvent) => {
      let msg: any;
      try { msg = JSON.parse(event.data as string); } catch { return; }

      if (msg.type === 'rep') {
        handleRep(msg);
      } else if (msg.type === 'imu') {
        handleImu(msg);
      } else if (msg.type === 'status') {
        const m: string = msg.message ?? '';
        if (m.includes('connected') && !m.includes('disconnected')) {
          setStatus('connected');
          console.log('[WS] ESP32 connected');
        } else if (m.includes('disconnected')) {
          setStatus('lost');
          console.log('[WS] ESP32 disconnected');
        }
        if (m === 'Set started' || m === 'Set ended' || m === 'Countdown started') {
          if (m === 'Set ended' && typeof msg.reps === 'number') {
            setRepCount(msg.reps);
          }
          setStatusMessage(m);
        }
      }
    };

    ws.onclose = () => {
      clearTimeout(fallbackTimer);
      if (wsRef.current === ws) {
        setStatus('lost');
        wsRef.current = null;
        console.log('[WS] Bridge disconnected');
      }
    };

    ws.onerror = () => {
      clearTimeout(fallbackTimer);
      // onclose fires next and handles status
    };
  }, []);

  // ── WebSocket disconnect ──────────────────────────────────────────
  const disconnect = useCallback(() => {
    if (wsRef.current) {
      teardownWS(wsRef.current);
      wsRef.current = null;
    }
    setStatus('disconnected');
  }, []);

  // ── Cleanup on unmount ────────────────────────────────────────────
  useEffect(() => {
    return () => {
      if (wsRef.current) {
        teardownWS(wsRef.current);
        wsRef.current = null;
      }
    };
  }, []);

  // ── No-ops (ESP32 doesn't accept write commands yet) ──────────────
  const sendExercise = useCallback((_key: string) => {}, []);

  const resetSet = useCallback(() => {
    setStartedAt.current = Date.now();
    setRepCount(0);
    setPeakVel(0);
    setAvgRange(0);
    setRepPeaks([]);
    setAxisBuffer([]);
    setLastRep(null);
    allSetPeaks.current = [];
  }, []);

  return {
    status,
    repCount,
    peakVel,
    avgRange,
    repPeaks,
    axisBuffer,
    lastRep,
    statusMessage,
    connect,
    disconnect,
    sendExercise,
    resetSet,
  };
}
