/**
 * BLE protocol parser, transport-agnostic.
 *
 * Parses messages from the ESP32 RepTracker firmware.
 *
 * REP event (one per completed rep):
 *   REP:1,PEAK:94.2,AXIS:0.02/-0.13/-0.99,DUR:850,TYPE:NORMAL
 *   AXIS is the principal axis the firmware found for the set, as a unit
 *   vector x/y/z in sensor coordinates. Older firmware sent one letter.
 *
 * IMU stream (~100Hz):
 *   GX:12.3,GY:-187.4,GZ:4.1,P:186.9
 *   P is the gyro projected onto the principal axis, the signal reps are
 *   counted on. It is 0 until the axis is known. Older firmware did not
 *   send it.
 *
 * Status (on boot / connect):
 *   STATUS:Ready,EX:Bicep Curl
 *   STATUS:BLE client connected
 */

// Parsed message union
export type ParsedMessage =
  | { type: 'rep';    count: number; peak: number; axis: string; duration: number; repType: string }
  | { type: 'imu';    gx: number; gy: number; gz: number; p?: number }
  | { type: 'status'; message: string; reps?: number }
  | { type: 'unknown' };

// VBT analysis result (returned by bridge POST /analyze_set)
export interface VBTAnalysis {
  estimated_rir:    number;
  stimulus_class:   'strength' | 'hypertrophy' | 'endurance' | 'failure';
  velocity_loss_pct: number;
  coaching_note:    string;
}

// Kept for useBluetooth.web.ts compatibility. Do not remove.
export interface RepEvent {
  rep:  number;
  pk:   number;
  axis: string;
}
export interface StreamFrame {
  gx: number;
  gy: number;
  gz: number;
}

// Parser
export function parseMessage(raw: string): ParsedMessage {
  const line = raw.trim();
  if (!line) return { type: 'unknown' };

  // Split into key:value pairs on comma
  const fields: Record<string, string> = {};
  for (const pair of line.split(',')) {
    const colon = pair.indexOf(':');
    if (colon === -1) continue;
    fields[pair.slice(0, colon).trim()] = pair.slice(colon + 1).trim();
  }

  // REP:1,PEAK:94.2,AXIS:0.02/-0.13/-0.99,DUR:850,TYPE:NORMAL
  if ('REP' in fields) {
    return {
      type:     'rep',
      count:    parseInt(fields['REP']  ?? '0', 10),
      peak:     parseFloat(fields['PEAK'] ?? '0'),
      axis:     fields['AXIS'] ?? '',
      duration: parseInt(fields['DUR']  ?? '0', 10),
      repType:  fields['TYPE'] ?? 'NORMAL',
    };
  }

  // GX:12.3,GY:-187.4,GZ:4.1,P:186.9
  if ('GX' in fields) {
    const p = fields['P'] !== undefined ? parseFloat(fields['P']) : NaN;
    return {
      type: 'imu',
      gx:   parseFloat(fields['GX'] ?? '0'),
      gy:   parseFloat(fields['GY'] ?? '0'),
      gz:   parseFloat(fields['GZ'] ?? '0'),
      ...(!isNaN(p) && { p }),
    };
  }

  // STATUS:Ready,EX:Bicep Curl  |  STATUS:Set ended,REPS:12
  if ('STATUS' in fields) {
    const repsStr = fields['REPS'];
    const reps    = repsStr !== undefined ? parseInt(repsStr, 10) : undefined;
    return {
      type:    'status',
      message: fields['STATUS'] ?? '',
      ...(reps !== undefined && !isNaN(reps) && { reps }),
    };
  }

  return { type: 'unknown' };
}
