import * as SQLite from 'expo-sqlite';

const DB_NAME = 'modular.db';

let _db: SQLite.SQLiteDatabase | null = null;

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (_db) return _db;
  _db = await SQLite.openDatabaseAsync(DB_NAME);
  await migrate(_db);
  return _db;
}

async function migrate(db: SQLite.SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS workouts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      date        TEXT NOT NULL,
      duration_s  INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS sets (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      workout_id   INTEGER NOT NULL REFERENCES workouts(id),
      exercise_key TEXT NOT NULL,
      set_number   INTEGER NOT NULL,
      reps         INTEGER NOT NULL DEFAULT 0,
      peak_vel     REAL NOT NULL DEFAULT 0,
      avg_range    REAL NOT NULL DEFAULT 0,
      axis_data    TEXT NOT NULL DEFAULT '[]',
      notes        TEXT
    );
  `);

  // Add new columns for existing DBs — SQLite errors if column already exists,
  // so each ALTER is wrapped in its own try/catch.
  for (const sql of [
    'ALTER TABLE sets ADD COLUMN weight_kg REAL',
    'ALTER TABLE sets ADD COLUMN rep_peaks TEXT',
    'ALTER TABLE sets ADD COLUMN analysis  TEXT',
  ]) {
    try { await db.execAsync(sql); } catch { /* column already exists */ }
  }
}

// ── Workouts ─────────────────────────────────────────────────────────

export async function createWorkout(date: string): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    'INSERT INTO workouts (date, duration_s) VALUES (?, 0)',
    [date]
  );
  return result.lastInsertRowId;
}

export async function finaliseWorkout(id: number, durationS: number) {
  const db = await getDb();
  await db.runAsync(
    'UPDATE workouts SET duration_s = ? WHERE id = ?',
    [durationS, id]
  );
}

export async function deleteWorkout(id: number) {
  const db = await getDb();
  await db.runAsync('DELETE FROM sets WHERE workout_id = ?', [id]);
  await db.runAsync('DELETE FROM workouts WHERE id = ?', [id]);
}

export interface WorkoutRow {
  id: number;
  date: string;
  duration_s: number;
}

export async function getRecentWorkouts(limit = 3): Promise<WorkoutRow[]> {
  const db = await getDb();
  return db.getAllAsync<WorkoutRow>(
    'SELECT * FROM workouts ORDER BY date DESC LIMIT ?',
    [limit]
  );
}

export async function getAllWorkouts(): Promise<WorkoutRow[]> {
  const db = await getDb();
  return db.getAllAsync<WorkoutRow>(
    'SELECT * FROM workouts ORDER BY date DESC'
  );
}

// ── Sets ──────────────────────────────────────────────────────────────

export interface SetRow {
  id: number;
  workout_id: number;
  exercise_key: string;
  set_number: number;
  reps: number;
  peak_vel: number;
  avg_range: number;
  axis_data: string;
  notes: string | null;
  weight_kg: number | null;
  rep_peaks: string | null;  // JSON: number[]
  analysis:  string | null;  // JSON: VBTAnalysis
}

export async function insertSet(params: {
  workoutId:   number;
  exerciseKey: string;
  setNumber:   number;
  reps:        number;
  peakVel:     number;
  avgRange:    number;
  axisData:    number[][];
  weightKg?:   number | null;
  repPeaks?:   number[];
  analysis?:   object | null;
}): Promise<number> {
  const db = await getDb();
  const result = await db.runAsync(
    `INSERT INTO sets
     (workout_id, exercise_key, set_number, reps, peak_vel, avg_range, axis_data,
      weight_kg, rep_peaks, analysis)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.workoutId,
      params.exerciseKey,
      params.setNumber,
      params.reps,
      params.peakVel,
      params.avgRange,
      JSON.stringify(params.axisData),
      params.weightKg ?? null,
      params.repPeaks ? JSON.stringify(params.repPeaks) : null,
      params.analysis ? JSON.stringify(params.analysis) : null,
    ]
  );
  return result.lastInsertRowId;
}

export async function getSetsForWorkout(workoutId: number): Promise<SetRow[]> {
  const db = await getDb();
  return db.getAllAsync<SetRow>(
    'SELECT * FROM sets WHERE workout_id = ? ORDER BY set_number ASC',
    [workoutId]
  );
}

// ── Aggregates ────────────────────────────────────────────────────────

export interface TodayStats {
  todaySets: number;
  todayReps: number;
  totalWorkouts: number;
}

export async function getTodayStats(): Promise<TodayStats> {
  const db = await getDb();
  const today = new Date().toISOString().slice(0, 10);

  const [statsRow] = await db.getAllAsync<{ sets: number; reps: number }>(
    `SELECT COUNT(s.id) as sets, COALESCE(SUM(s.reps), 0) as reps
     FROM sets s
     JOIN workouts w ON w.id = s.workout_id
     WHERE w.date LIKE ?`,
    [`${today}%`]
  );

  const [countRow] = await db.getAllAsync<{ count: number }>(
    'SELECT COUNT(*) as count FROM workouts'
  );

  return {
    todaySets:     statsRow?.sets ?? 0,
    todayReps:     statsRow?.reps ?? 0,
    totalWorkouts: countRow?.count ?? 0,
  };
}

export interface ExerciseHistory {
  sets: number;
  avgReps: number;
}

export async function getExerciseHistory(key: string): Promise<ExerciseHistory | null> {
  const db = await getDb();
  const [row] = await db.getAllAsync<{ sets: number; avgReps: number }>(
    `SELECT COUNT(*) as sets, AVG(reps) as avgReps
     FROM sets WHERE exercise_key = ?`,
    [key]
  );
  if (!row || row.sets === 0) return null;
  return { sets: row.sets, avgReps: Math.round(row.avgReps) };
}

