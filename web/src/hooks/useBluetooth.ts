/**
 * useBluetooth — real BLE implementation using react-native-ble-plx.
 *
 * Connects to the ESP32 RepTracker by device name.
 * Subscribes to REP and IMU characteristics under the Nordic UART service.
 *
 * Device:           RepTracker (ESP32-WROOM-32)
 * Service UUID:     6E400001-B5A3-F393-E0A9-E50E24DCCA9E
 * REP char UUID:    6E400003-B5A3-F393-E0A9-E50E24DCCA9E  (notifies once per rep)
 * IMU char UUID:    6E400004-B5A3-F393-E0A9-E50E24DCCA9E  (notifies at ~100Hz)
 *
 * To swap transport in the future: only this file needs to change.
 * protocol.ts and all screen components remain untouched.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { BleManager, Device, Subscription } from 'react-native-ble-plx';
import { Buffer } from 'buffer';
import { parseMessage } from '../lib/protocol';
import type { RepEvent } from '../lib/protocol';

// ── BLE constants ────────────────────────────────────────────────────
const DEVICE_NAME   = 'RepTracker';
const SERVICE_UUID  = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
const REP_CHAR_UUID = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
const IMU_CHAR_UUID = '6E400004-B5A3-F393-E0A9-E50E24DCCA9E';

const IMU_BUFFER_SIZE  = 100;   // last ~1 second at 100Hz
const PEAK_WINDOW_SIZE = 5;     // reps to average for avgRange

// ── Public types ─────────────────────────────────────────────────────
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

// ── Hook ─────────────────────────────────────────────────────────────
export function useBluetooth(
  _onRepConfirmed?: (rep: RepEvent) => void,
  _onStream?:       (frame: { gx: number; gy: number; gz: number }) => void,
): BluetoothState {
  const managerRef   = useRef<BleManager | null>(null);
  const deviceRef    = useRef<Device | null>(null);
  const repSubRef    = useRef<Subscription | null>(null);
  const imuSubRef    = useRef<Subscription | null>(null);
  const allSetPeaks  = useRef<number[]>([]);  // full set, never trimmed

  const [status,     setStatus]     = useState<ConnectionStatus>('disconnected');
  const [repCount,   setRepCount]   = useState(0);
  const [peakVel,    setPeakVel]    = useState(0);
  const [avgRange,   setAvgRange]   = useState(0);
  const [repPeaks,   setRepPeaks]   = useState<number[]>([]);
  const [axisBuffer, setAxisBuffer] = useState<number[]>([]);
  const [lastRep,    setLastRep]    = useState<RepEvent | null>(null);

  // Create BleManager once on mount
  useEffect(() => {
    managerRef.current = new BleManager();
    return () => {
      repSubRef.current?.remove();
      imuSubRef.current?.remove();
      deviceRef.current?.cancelConnection();
      managerRef.current?.destroy();
    };
  }, []);

  const connect = useCallback(() => {
    const manager = managerRef.current;
    if (!manager) return;

    setStatus('scanning');

    manager.startDeviceScan(null, null, async (error, device) => {
      if (error) {
        console.warn('[BLE] scan error:', error.message);
        setStatus('disconnected');
        return;
      }

      if (device?.name !== DEVICE_NAME) return;

      manager.stopDeviceScan();
      setStatus('connecting');

      try {
        const connected = await device.connect();
        await connected.discoverAllServicesAndCharacteristics();
        deviceRef.current = connected;
        setStatus('connected');

        // ── REP notifications ───────────────────────────────────────
        repSubRef.current = connected.monitorCharacteristicForService(
          SERVICE_UUID,
          REP_CHAR_UUID,
          (err, char) => {
            if (err || !char?.value) return;
            const raw = Buffer.from(char.value, 'base64').toString('utf-8');
            const msg = parseMessage(raw);
            if (msg.type !== 'rep') return;

            setRepCount(msg.count);
            setPeakVel(msg.peak);

            allSetPeaks.current = [...allSetPeaks.current, msg.peak];
            setRepPeaks([...allSetPeaks.current]);
            // avgRange smoothed over last PEAK_WINDOW_SIZE reps for display
            const window = allSetPeaks.current.slice(-PEAK_WINDOW_SIZE);
            const avg    = window.reduce((a, b) => a + b, 0) / window.length;
            setAvgRange(Math.round(avg * 10) / 10);

            const repEvent: RepEvent = { rep: msg.count, pk: msg.peak, axis: msg.axis };
            setLastRep(repEvent);
            _onRepConfirmed?.(repEvent);
          }
        );

        // ── IMU notifications ───────────────────────────────────────
        imuSubRef.current = connected.monitorCharacteristicForService(
          SERVICE_UUID,
          IMU_CHAR_UUID,
          (err, char) => {
            if (err || !char?.value) return;
            const raw = Buffer.from(char.value, 'base64').toString('utf-8');
            const msg = parseMessage(raw);
            if (msg.type !== 'imu') return;

            setAxisBuffer(prev => {
              const next = [...prev, msg.gy];
              return next.length > IMU_BUFFER_SIZE
                ? next.slice(next.length - IMU_BUFFER_SIZE)
                : next;
            });
            _onStream?.({ gx: msg.gx, gy: msg.gy, gz: msg.gz });
          }
        );

        // ── Unexpected disconnect ───────────────────────────────────
        connected.onDisconnected(() => {
          setStatus('lost');
          repSubRef.current?.remove();
          imuSubRef.current?.remove();
          repSubRef.current = null;
          imuSubRef.current = null;
          deviceRef.current = null;
        });

      } catch (e) {
        console.warn('[BLE] connect error:', e);
        setStatus('disconnected');
      }
    });
  }, []);

  const disconnect = useCallback(() => {
    managerRef.current?.stopDeviceScan();
    repSubRef.current?.remove();
    imuSubRef.current?.remove();
    repSubRef.current = null;
    imuSubRef.current = null;
    deviceRef.current?.cancelConnection();
    deviceRef.current = null;
    setStatus('disconnected');
  }, []);

  // No-ops — ESP32 does not yet accept BLE write commands
  const sendExercise = useCallback((_key: string) => {}, []);

  const resetSet = useCallback(() => {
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
    statusMessage: '',
    connect,
    disconnect,
    sendExercise,
    resetSet,
  };
}
