/**
 * mockBLE — simulates realistic gyroscope streaming and rep events.
 *
 * Produces sinusoidal axis data at 5Hz with a rep event every ~8s.
 * Used by useBluetooth stub so all screen components receive live-looking
 * data through the same interface with no changes needed.
 */

export interface MockFrame {
  ax: number;
  ay: number;
  az: number;
}

export interface MockRepEvent {
  rep:      number;
  peakVel:  number;
  avgRange: number;
}

export interface MockBLEHandle {
  stop: () => void;
}

const STREAM_HZ   = 5;    // frames per second
const REP_EVERY_S = 8;    // seconds between simulated reps

export function startMockBLE(
  onFrame: (frame: MockFrame) => void,
  onRep:   (rep: MockRepEvent) => void,
): MockBLEHandle {
  let t         = 0;
  let repCount  = 0;
  let totalRange = 0;
  let lastRepAt = 0;
  let frameId: ReturnType<typeof setInterval>;

  frameId = setInterval(() => {
    t += 1 / STREAM_HZ;

    // Realistic bicep-curl-like sinusoidal signal on Y axis
    const ay =  120 * Math.sin(2 * Math.PI * 0.5 * t);   // ~0.5Hz curl cycle
    const ax =   20 * Math.sin(2 * Math.PI * 0.3 * t + 0.5);
    const az =   15 * Math.cos(2 * Math.PI * 0.4 * t + 1.0);

    onFrame({ ax, ay, az });

    // Trigger a rep every REP_EVERY_S seconds
    if (t - lastRepAt >= REP_EVERY_S) {
      lastRepAt  = t;
      repCount  += 1;
      const peakVel  = 110 + Math.random() * 60;   // 110–170 °/s
      const range    = 95  + Math.random() * 30;    // 95–125 °
      totalRange    += range;
      onRep({
        rep:      repCount,
        peakVel:  Math.round(peakVel * 10) / 10,
        avgRange: Math.round((totalRange / repCount) * 10) / 10,
      });
    }
  }, 1000 / STREAM_HZ);

  return { stop: () => clearInterval(frameId) };
}
