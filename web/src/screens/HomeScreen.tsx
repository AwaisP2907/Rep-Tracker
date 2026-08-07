import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import {
  getTodayStats, getRecentWorkouts, getSetsForWorkout,
  type WorkoutRow, type TodayStats,
} from '../lib/database';
import { EXERCISE_MAP } from '../lib/exercises';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';
import type { ConnectionStatus } from '../hooks/useBluetooth';
import type { AppView } from '../../App';

interface Props {
  bleStatus:  ConnectionStatus;
  onNavigate: (view: AppView) => void;
  onDemoSet:  () => void;
}

export function HomeScreen({ bleStatus, onNavigate, onDemoSet }: Props) {
  const r = useResponsive();
  const [stats,   setStats]   = useState<TodayStats>({ todaySets: 0, todayReps: 0, totalWorkouts: 0 });
  const [recents, setRecents] = useState<WorkoutRow[]>([]);
  const [rowMeta, setRowMeta] = useState<Record<number, { exercises: string; totalReps: number }>>({});

  useEffect(() => { loadData(); }, []);

  async function loadData() {
    const [s, rec] = await Promise.all([getTodayStats(), getRecentWorkouts(3)]);
    setStats(s);
    setRecents(rec);

    const meta: typeof rowMeta = {};
    await Promise.all(
      rec.map(async w => {
        const sets = await getSetsForWorkout(w.id);
        const exKeys = [...new Set(sets.map(s => s.exercise_key))];
        const exNames = exKeys.map(k => EXERCISE_MAP[k as keyof typeof EXERCISE_MAP]?.name ?? k);
        const totalReps = sets.reduce((acc, s) => acc + s.reps, 0);
        meta[w.id] = { exercises: exNames.join(', '), totalReps };
      })
    );
    setRowMeta(meta);
  }

  function formatDate(iso: string) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

  return (
    <View style={styles.root}>
      {/* Wordmark */}
      <View style={[styles.header, { marginBottom: r.sp.lg }]}>
        <View>
          <Text style={[styles.wordmark, { fontSize: r.fs.title }]}>REPTRACK</Text>
          <Text style={[styles.wordmarkSub, { fontSize: r.fs.caption - 2 }]}>v1 · ESP32</Text>
        </View>
      </View>

      {/* Stats row */}
      <View style={[styles.statsRow, { gap: r.card.gap, marginBottom: r.sp.lg }]}>
        <StatCard value={stats.todaySets}     label="TODAY'S SETS"    r={r} />
        <StatCard value={stats.todayReps}     label="TODAY'S REPS"    r={r} />
        <StatCard value={stats.totalWorkouts} label="TOTAL SESSIONS"  r={r} />
      </View>

      {/* 7-day activity */}
      <Text style={[styles.activityLabel, { fontSize: r.fs.section, marginBottom: r.sp.xs, marginTop: r.sp.md }]}>
        7-DAY ACTIVITY
      </Text>
      <View style={[styles.activityRow, { gap: r.sp.xs, marginBottom: r.sp.lg }]}>
        {days.map((d, i) => (
          <View key={i} style={styles.activityCol}>
            <View style={[styles.activityBar, { height: Math.round(80 * r.s) }]} />
            <Text style={[styles.activityDay, { fontSize: r.fs.caption }]}>{d}</Text>
          </View>
        ))}
      </View>

      {/* Start workout */}
      <TouchableOpacity
        style={[styles.startBtn, { paddingVertical: r.btn.py }]}
        onPress={() => onNavigate('exerciseSelect')}
      >
        <Text style={[styles.startBtnText, { fontSize: r.btn.fontSize }]}>START WORKOUT</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={[styles.demoBtn, { paddingVertical: r.sp.sm }]}
        onPress={onDemoSet}
        activeOpacity={0.7}
      >
        <Text style={[styles.demoBtnText, { fontSize: r.fs.caption }]}>DEMO SET</Text>
      </TouchableOpacity>

      {/* Recent sessions */}
      <Text style={[styles.sectionLabel, { fontSize: r.fs.section, marginTop: r.sp.lg, marginBottom: r.sp.sm }]}>
        RECENT SESSIONS
      </Text>

      {recents.length === 0 ? (
        <Text style={[styles.emptyText, { fontSize: r.fs.body, marginTop: r.sp.lg }]}>
          No sessions logged yet.
        </Text>
      ) : (
        recents.map(w => (
          <TouchableOpacity
            key={w.id}
            onPress={() => onNavigate('history')}
            activeOpacity={0.7}
          >
            <View style={[styles.sessionRow, { paddingVertical: r.sp.sm }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sessionDate, { fontSize: r.fs.body }]}>{formatDate(w.date)}</Text>
                <Text style={[styles.sessionEx, { fontSize: r.fs.caption }]} numberOfLines={1}>
                  {rowMeta[w.id]?.exercises ?? '—'}
                </Text>
              </View>
              <Text style={[styles.sessionReps, { fontSize: r.fs.body }]}>
                {rowMeta[w.id]?.totalReps ?? 0} reps
              </Text>
            </View>
          </TouchableOpacity>
        ))
      )}
    </View>
  );
}

type R = ReturnType<typeof useResponsive>;

function StatCard({ value, label, r }: { value: number; label: string; r: R }) {
  return (
    <View style={[styles.statCard, { padding: r.card.pad, minHeight: r.card.minHeight }]}>
      <Text style={[styles.statValue, { fontSize: r.fs.hero }]}>{String(value)}</Text>
      <Text style={[styles.statLabel, { fontSize: r.fs.caption }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection:  'row',
    justifyContent: 'space-between',
    alignItems:     'center',
  },
  wordmark: {
    fontFamily:    fonts.orbitron,
    color:         colors.accent,
    letterSpacing: 3,
  },
  wordmarkSub: {
    fontFamily:    fonts.mono,
    color:         colors.steel,
    letterSpacing: 2,
    marginTop:     4,
  },
  statsRow: {
    flexDirection: 'row',
  },
  statCard: {
    flex:            1,
    alignItems:      'center',
    justifyContent:  'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    6,
  },
  statValue: {
    fontFamily: fonts.orbitron,
    color:      colors.accent,
  },
  statLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
    marginTop:     6,
    textAlign:     'center',
  },
  activityLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems:    'flex-end',
  },
  activityCol: {
    flex:       1,
    alignItems: 'center',
  },
  activityBar: {
    width:           '100%',
    borderRadius:    3,
    backgroundColor: 'rgba(250,199,117,0.15)',
    marginBottom:    6,
  },
  activityDay: {
    fontFamily: fonts.mono,
    color:      colors.steel,
  },
  startBtn: {
    backgroundColor: colors.accent,
    alignItems:      'center',
    marginBottom:    8,
    width:           '100%',
  },
  startBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         '#0C2340',
  },
  demoBtn: {
    borderWidth:  1,
    borderColor:  'rgba(255,255,255,0.12)',
    alignItems:   'center',
    marginBottom: 8,
    width:        '100%',
  },
  demoBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steel,
  },
  sectionLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  sessionRow: {
    flexDirection:     'row',
    alignItems:        'center',
    justifyContent:    'space-between',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.border,
  },
  sessionDate: {
    fontFamily: fonts.rajdhani,
    color:      colors.steelDk,
  },
  sessionEx: {
    fontFamily: fonts.rajdhaniReg,
    color:      colors.steel,
    marginTop:  2,
  },
  sessionReps: {
    fontFamily:    fonts.mono,
    letterSpacing: 0.5,
    color:         colors.accent,
  },
  emptyText: {
    fontFamily: fonts.rajdhaniReg,
    color:      colors.steel,
    textAlign:  'center',
  },
});
