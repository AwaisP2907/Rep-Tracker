/**
 * useWorkoutState — active workout session state.
 * Tracks sets accumulated during a workout and prepares data for SQLite write.
 */

import { useState, useRef, useCallback } from 'react';
import type { ExerciseKey } from '../lib/exercises';
import type { VBTAnalysis } from '../lib/protocol';

export interface SetRecord {
  exerciseKey:  ExerciseKey;
  setNumber:    number;
  reps:         number;
  peakVel:      number;
  avgRange:     number;
  axisData:     number[][];   // 5Hz samples: [[ax,ay,az], ...]
  repPeaks:     number[];     // per-rep peak ω for this set
  weightKg:     number | null;
  analysis:     VBTAnalysis | null;
}

export interface WorkoutState {
  workoutStartMs:      number | null;
  sets:                SetRecord[];
  currentSetNum:       number;
  isActive:            boolean;
  startWorkout:        () => void;
  commitSet:           (set: Omit<SetRecord, 'setNumber'>) => SetRecord;
  updateLastSetAnalysis: (analysis: VBTAnalysis | null) => void;
  endWorkout:          () => { durationS: number; sets: SetRecord[] };
  discardWorkout:      () => void;
}

export function useWorkoutState(): WorkoutState {
  const startMsRef = useRef<number | null>(null);
  const [sets,          setSets]          = useState<SetRecord[]>([]);
  const [currentSetNum, setCurrentSetNum] = useState(1);
  const [isActive,      setIsActive]      = useState(false);

  const startWorkout = useCallback(() => {
    startMsRef.current = Date.now();
    setSets([]);
    setCurrentSetNum(1);
    setIsActive(true);
  }, []);

  const commitSet = useCallback((partial: Omit<SetRecord, 'setNumber'>): SetRecord => {
    const record: SetRecord = { ...partial, setNumber: currentSetNum };
    setSets(prev => [...prev, record]);
    setCurrentSetNum(prev => prev + 1);
    return record;
  }, [currentSetNum]);

  const updateLastSetAnalysis = useCallback((analysis: VBTAnalysis | null) => {
    setSets(prev => {
      if (prev.length === 0) return prev;
      const last = { ...prev[prev.length - 1], analysis };
      return [...prev.slice(0, -1), last];
    });
  }, []);

  const endWorkout = useCallback(() => {
    const durationS = startMsRef.current
      ? Math.round((Date.now() - startMsRef.current) / 1000)
      : 0;
    setIsActive(false);
    return { durationS, sets };
  }, [sets]);

  const discardWorkout = useCallback(() => {
    startMsRef.current = null;
    setSets([]);
    setCurrentSetNum(1);
    setIsActive(false);
  }, []);

  return {
    workoutStartMs:      startMsRef.current,
    sets,
    currentSetNum,
    isActive,
    startWorkout,
    commitSet,
    updateLastSetAnalysis,
    endWorkout,
    discardWorkout,
  };
}
