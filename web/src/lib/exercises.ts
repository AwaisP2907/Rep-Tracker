export type ExerciseKey = 'CURL' | 'BENCH' | 'ROW' | 'LATERAL' | 'TRICEP' | 'PRESS';
export type AxisKey = 'X' | 'Y' | 'Z';

export interface Exercise {
  key: ExerciseKey;
  name: string;
  muscle: string;
  axis: AxisKey;
}

export const EXERCISES: Exercise[] = [
  { key: 'CURL',    name: 'Bicep Curl',       muscle: 'Biceps',     axis: 'Z' },
  { key: 'BENCH',   name: 'Bench Press',      muscle: 'Chest',      axis: 'Y' },
  { key: 'ROW',     name: 'Cable Row',        muscle: 'Back',       axis: 'Y' },
  { key: 'LATERAL', name: 'Lateral Raise',    muscle: 'Shoulders',  axis: 'X' },
  { key: 'TRICEP',  name: 'Tricep Pushdown',  muscle: 'Triceps',    axis: 'Y' },
  { key: 'PRESS',   name: 'Overhead Press',   muscle: 'Shoulders',  axis: 'Y' },
];

export const EXERCISE_MAP = Object.fromEntries(
  EXERCISES.map(e => [e.key, e])
) as Record<ExerciseKey, Exercise>;
