import React, { useEffect, useState } from 'react';
import {
  View, Text, TouchableOpacity,
  StyleSheet, LayoutAnimation,
} from 'react-native';
import {
  getAllWorkouts, getSetsForWorkout,
  type WorkoutRow, type SetRow,
} from '../lib/database';
import { EXERCISE_MAP } from '../lib/exercises';
import type { VBTAnalysis } from '../lib/protocol';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';

const STIMULUS_COLOR: Record<VBTAnalysis['stimulus_class'], string> = {
  strength:    '#60A5FA',
  hypertrophy: colors.accent,
  endurance:   colors.accent2,
  failure:     '#EF4444',
};

interface WorkoutWithSets extends WorkoutRow {
  sets: SetRow[];
}

export function HistoryScreen() {
  const r = useResponsive();
  const [workouts, setWorkouts] = useState<WorkoutWithSets[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);

  useEffect(() => { loadWorkouts(); }, []);

  async function loadWorkouts() {
    const ws = await getAllWorkouts();
    const withSets = await Promise.all(
      ws.map(async w => {
        const sets = await getSetsForWorkout(w.id);
        return { ...w, sets };
      })
    );
    setWorkouts(withSets);
  }

  function toggleExpand(id: number) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded(prev => (prev === id ? null : id));
  }

  function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString('en-CA', {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
  }

  function formatDuration(s: number) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}m ${sec}s`;
  }

  if (workouts.length === 0) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={[styles.emptyTitle, { fontSize: r.fs.section }]}>NO SESSIONS LOGGED</Text>
        <Text style={[styles.emptyBody, { fontSize: r.fs.body }]}>
          Complete a workout and save it to see your history here.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Text style={[styles.screenTitle, { fontSize: r.fs.section, marginBottom: r.sp.lg }]}>
        SESSIONS
      </Text>

      {workouts.map(w => {
        const isOpen    = expanded === w.id;
        const exKeys    = [...new Set(w.sets.map(s => s.exercise_key))];
        const exNames   = exKeys.map(k => EXERCISE_MAP[k as keyof typeof EXERCISE_MAP]?.name ?? k);
        const totalReps = w.sets.reduce((sum, s) => sum + s.reps, 0);

        return (
          <TouchableOpacity
            key={w.id}
            activeOpacity={0.8}
            onPress={() => toggleExpand(w.id)}
          >
            <View style={[styles.workoutRow, { paddingVertical: r.sp.md }]}>
              {/* Row summary */}
              <View style={styles.cardRow}>
                <View style={styles.cardLeft}>
                  <Text style={[styles.cardDate, { fontSize: r.fs.body }]}>{formatDate(w.date)}</Text>
                  <Text style={[styles.cardEx, { fontSize: r.fs.caption }]} numberOfLines={1}>
                    {exNames.join(' · ')}
                  </Text>
                </View>
                <View style={styles.cardRight}>
                  <Text style={[styles.cardReps, { fontSize: r.fs.heading }]}>{totalReps}</Text>
                  <Text style={[styles.cardRepsLabel, { fontSize: r.fs.caption }]}>REPS</Text>
                  <Text style={[styles.cardDuration, { fontSize: r.fs.caption }]}>{formatDuration(w.duration_s)}</Text>
                </View>
              </View>

              {/* Expanded detail */}
              {isOpen && (
                <View style={[styles.detail, { marginTop: r.sp.md }]}>
                  <View style={[styles.detailDivider, { marginBottom: r.sp.sm }]} />
                  {w.sets.map(s => {
                    const ex = EXERCISE_MAP[s.exercise_key as keyof typeof EXERCISE_MAP];
                    return (
                      <View key={s.id} style={[styles.setRow, { marginBottom: r.sp.sm }]}>
                        <Text style={[styles.setLabel, { fontSize: r.fs.caption }]}>
                          SET {s.set_number}  ·  {ex?.name ?? s.exercise_key}
                        </Text>
                        <View style={[styles.setStats, { gap: r.sp.sm }]}>
                          <Text style={[styles.setStat, { fontSize: r.fs.caption }]}>{s.reps} reps</Text>
                          <Text style={[styles.setStat, { fontSize: r.fs.caption }]}>{s.peak_vel.toFixed(1)} °/s pk</Text>
                          <Text style={[styles.setStat, { fontSize: r.fs.caption }]}>{s.avg_range.toFixed(1)}° range</Text>
                        </View>
                        {(() => {
                          if (!s.analysis) return null;
                          try {
                            const a: VBTAnalysis = JSON.parse(s.analysis);
                            const col = STIMULUS_COLOR[a.stimulus_class] ?? colors.steel;
                            return (
                              <View style={[styles.stimulusRow, { marginTop: r.sp.xs }]}>
                                <View style={[styles.stimulusBadge, { borderColor: col, backgroundColor: `${col}18` }]}>
                                  <Text style={[styles.stimulusText, { fontSize: r.fs.caption - 1, color: col }]}>
                                    {a.stimulus_class.toUpperCase()}
                                  </Text>
                                </View>
                                <Text style={[styles.stimulusLoss, { fontSize: r.fs.caption - 1 }]}>
                                  {a.velocity_loss_pct.toFixed(1)}% loss · RIR ~{a.estimated_rir}
                                </Text>
                              </View>
                            );
                          } catch { return null; }
                        })()}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  screenTitle: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steelDk,
  },
  workoutRow: {
    borderBottomWidth: 0.5,
    borderBottomColor: colors.border,
  },
  cardRow: {
    flexDirection:  'row',
    justifyContent: 'space-between',
    alignItems:     'flex-start',
  },
  cardLeft: {
    flex:        1,
    marginRight: 8,
  },
  cardDate: {
    fontFamily: fonts.rajdhani,
    color:      colors.steelDk,
  },
  cardEx: {
    fontFamily: fonts.rajdhaniReg,
    color:      colors.steel,
    marginTop:  2,
  },
  cardRight: {
    alignItems: 'flex-end',
  },
  cardReps: {
    fontFamily: fonts.orbitron,
    color:      colors.accent,
  },
  cardRepsLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
  },
  cardDuration: {
    fontFamily:    fonts.mono,
    letterSpacing: 0.5,
    color:         colors.steel,
    marginTop:     4,
  },
  detail: {},
  detailDivider: {
    height:          0.5,
    backgroundColor: colors.border,
  },
  setRow: {},
  setLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.accent,
    marginBottom:  3,
  },
  setStats: {
    flexDirection: 'row',
  },
  setStat: {
    fontFamily:    fonts.mono,
    letterSpacing: 0.5,
    color:         colors.steelDk,
  },
  stimulusRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           8,
  },
  stimulusBadge: {
    borderWidth:       1,
    paddingVertical:   2,
    paddingHorizontal: 7,
  },
  stimulusText: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
  },
  stimulusLoss: {
    fontFamily:    fonts.mono,
    letterSpacing: 0.5,
    color:         colors.steel,
  },
  emptyWrap: {
    flex:           1,
    alignItems:     'center',
    justifyContent: 'center',
    padding:        40,
  },
  emptyTitle: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
    marginBottom:  16,
  },
  emptyBody: {
    fontFamily: fonts.rajdhaniReg,
    color:      colors.steel,
    textAlign:  'center',
  },
});
