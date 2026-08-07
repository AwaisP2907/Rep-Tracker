import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity,
  StyleSheet, Alert,
} from 'react-native';
import { createWorkout, finaliseWorkout, insertSet } from '../lib/database';
import { EXERCISE_MAP } from '../lib/exercises';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';
import type { SetRecord } from '../hooks/useWorkoutState';

interface Props {
  sets:        SetRecord[];
  durationS:   number;
  onSaved:     () => void;
  onDiscarded: () => void;
}

export function WorkoutSummaryScreen({
  sets,
  durationS,
  onSaved,
  onDiscarded,
}: Props) {
  const r = useResponsive();
  const [saving, setSaving] = useState(false);

  const totalReps = sets.reduce((sum, s) => sum + s.reps, 0);

  const byExercise: Record<string, SetRecord[]> = {};
  for (const s of sets) {
    (byExercise[s.exerciseKey] ??= []).push(s);
  }

  function formatDuration(s: number) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return [h, m, sec].map(n => String(n).padStart(2, '0')).join(':');
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);

    try {
      const workoutId = await createWorkout(new Date().toISOString());
      await finaliseWorkout(workoutId, durationS);

      await Promise.all(
        sets.map(s =>
          insertSet({
            workoutId:   workoutId,
            exerciseKey: s.exerciseKey,
            setNumber:   s.setNumber,
            reps:        s.reps,
            peakVel:     s.peakVel,
            avgRange:    s.avgRange,
            axisData:    s.axisData.map(v => [v]),
            weightKg:    s.weightKg,
            repPeaks:    s.repPeaks,
            analysis:    s.analysis,
          })
        )
      );

      onSaved();
    } catch (e) {
      console.error('[DB] save failed:', e);
      setSaving(false);
    }
  }

  function handleDiscard() {
    Alert.alert(
      'Discard workout?',
      'This session will not be saved.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => { onDiscarded(); },
        },
      ]
    );
  }

  return (
    <View style={styles.root}>
      <Text style={[styles.title, { fontSize: r.fs.section, marginBottom: r.sp.lg }]}>
        WORKOUT COMPLETE
      </Text>

      {/* Duration + total reps */}
      <View style={[styles.topStats, { gap: r.card.gap, marginBottom: r.sp.lg }]}>
        <View style={[styles.topCard, { padding: r.card.pad }]}>
          <Text style={[styles.topValue, { fontSize: r.fs.display }]}>{formatDuration(durationS)}</Text>
          <Text style={[styles.topLabel, { fontSize: r.fs.caption }]}>DURATION</Text>
        </View>
        <View style={[styles.topCard, { padding: r.card.pad }]}>
          <Text style={[styles.topValue, { fontSize: r.fs.display }]}>{totalReps}</Text>
          <Text style={[styles.topLabel, { fontSize: r.fs.caption }]}>TOTAL REPS</Text>
        </View>
      </View>

      {/* Per-exercise breakdown */}
      <Text style={[styles.sectionLabel, { fontSize: r.fs.section, marginBottom: r.sp.sm }]}>
        EXERCISE BREAKDOWN
      </Text>
      {Object.entries(byExercise).map(([key, exSets]) => (
        <View key={key} style={[styles.exCard, { marginBottom: r.sp.sm, padding: r.card.pad }]}>
          <Text style={[styles.exName, { fontSize: r.fs.heading }]}>
            {EXERCISE_MAP[key as keyof typeof EXERCISE_MAP]?.name ?? key}
          </Text>
          <Text style={[styles.exSets, { fontSize: r.fs.caption, marginBottom: r.sp.sm }]}>
            {exSets.length} sets
          </Text>
          <View style={[styles.repRow, { gap: r.sp.sm }]}>
            {exSets.map(s => (
              <View key={s.setNumber} style={[styles.repChip, { paddingVertical: r.sp.xs, paddingHorizontal: r.sp.sm }]}>
                <Text style={[styles.repChipText, { fontSize: r.fs.caption }]}>{s.reps}</Text>
              </View>
            ))}
          </View>
        </View>
      ))}

      {/* Actions */}
      <View style={[styles.actions, { marginTop: r.sp.xl, gap: r.sp.sm }]}>
        <TouchableOpacity
          style={[styles.saveBtn, saving && styles.saveBtnDisabled, { paddingVertical: r.btn.py }]}
          onPress={handleSave}
          disabled={saving}
        >
          <Text style={[styles.saveBtnText, { fontSize: r.btn.fontSize }]}>
            {saving ? 'SAVING…' : 'SAVE WORKOUT'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.discardBtn, { paddingVertical: r.btn.py }]}
          onPress={handleDiscard}
        >
          <Text style={[styles.discardBtnText, { fontSize: r.btn.fontSize }]}>DISCARD</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  title: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.accent,
  },
  topStats: {
    flexDirection: 'row',
  },
  topCard: {
    flex:            1,
    alignItems:      'center',
    justifyContent:  'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
  },
  topValue: {
    fontFamily: fonts.orbitron,
    color:      colors.steelDk,
  },
  topLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
    marginTop:     6,
  },
  sectionLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  exCard: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
  },
  exName: {
    fontFamily:   fonts.rajdhani,
    color:        colors.steelDk,
    marginBottom: 2,
  },
  exSets: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
  },
  repRow: {
    flexDirection: 'row',
    flexWrap:      'wrap',
  },
  repChip: {
    borderWidth:  1,
    borderColor:  colors.accent,
  },
  repChipText: {
    fontFamily: fonts.orbitron,
    color:      colors.accent,
  },
  actions: {
    gap: 8,
  },
  saveBtn: {
    backgroundColor: colors.accent,
    alignItems:      'center',
    width:           '100%',
  },
  saveBtnDisabled: {
    backgroundColor: colors.border,
  },
  saveBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         '#0C2340',
  },
  discardBtn: {
    borderWidth:  1,
    borderColor:  colors.steel,
    alignItems:   'center',
    width:        '100%',
  },
  discardBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steel,
  },
});
