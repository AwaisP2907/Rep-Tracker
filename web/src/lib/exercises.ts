export type ExerciseKey = 'CURL' | 'BENCH' | 'ROW' | 'LATERAL' | 'TRICEP' | 'PRESS';

export interface Exercise {
  key: ExerciseKey;
  name: string;
  muscle: string;
}

export const EXERCISES: Exercise[] = [
  { key: 'CURL',    name: 'Bicep Curl',       muscle: 'Biceps'    },
  { key: 'BENCH',   name: 'Bench Press',      muscle: 'Chest'     },
  { key: 'ROW',     name: 'Cable Row',        muscle: 'Back'      },
  { key: 'LATERAL', name: 'Lateral Raise',    muscle: 'Shoulders' },
  { key: 'TRICEP',  name: 'Tricep Pushdown',  muscle: 'Triceps'   },
  { key: 'PRESS',   name: 'Overhead Press',   muscle: 'Shoulders' },
];

export const EXERCISE_MAP = Object.fromEntries(
  EXERCISES.map(e => [e.key, e])
) as Record<ExerciseKey, Exercise>;
