import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { getExerciseHistory } from '../lib/database';
import { EXERCISES, type ExerciseKey } from '../lib/exercises';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';

interface Props {
  onSelect: (key: ExerciseKey, weightKg: number | null) => void;
}

export function ExerciseSelectScreen({ onSelect }: Props) {
  const r = useResponsive();
  const [history, setHistory] = useState<Record<string, { sets: number; avgReps: number } | null>>({});
  // weight input value per exercise key (stored as string for TextInput)
  const [weights, setWeights] = useState<Record<string, string>>({});

  useEffect(() => {
    loadHistory();
  }, []);

  async function loadHistory() {
    const results = await Promise.all(
      EXERCISES.map(async ex => {
        const h = await getExerciseHistory(ex.key);
        return [ex.key, h] as const;
      })
    );
    setHistory(Object.fromEntries(results));
  }

  function handleWeightChange(key: string, value: string) {
    // Allow digits and a single decimal point only
    const cleaned = value.replace(/[^0-9.]/g, '').replace(/^(\d*\.?\d*).*$/, '$1');
    setWeights(prev => ({ ...prev, [key]: cleaned }));
  }

  function handleSelect(key: ExerciseKey) {
    const raw = weights[key];
    const parsed = raw ? parseFloat(raw) : NaN;
    onSelect(key, isNaN(parsed) || parsed <= 0 ? null : parsed);
  }

  return (
    <View style={styles.root}>
      <Text style={[styles.title, { fontSize: r.fs.section, marginBottom: r.sp.md }]}>
        SELECT EXERCISE
      </Text>

      <View style={[styles.grid, { gap: r.card.gap }]}>
        {EXERCISES.map(ex => {
          const h = history[ex.key];
          return (
            <View key={ex.key} style={[styles.card, { padding: r.card.pad, minHeight: r.card.minHeight }]}>
              {/* Tappable area — exercise info only */}
              <TouchableOpacity
                style={styles.cardMain}
                onPress={() => handleSelect(ex.key)}
                activeOpacity={0.7}
              >
                <Text style={[styles.exName, { fontSize: r.fs.heading }]}>{ex.name}</Text>
                <Text style={[styles.muscle, { fontSize: r.fs.caption }]}>{ex.muscle}</Text>
                <Text style={[styles.historyText, { fontSize: r.fs.caption }]}>
                  {h ? `${h.sets} sets · ${h.avgReps} avg reps` : '—'}
                </Text>
              </TouchableOpacity>

              {/* Weight input — separate from tap target */}
              <View style={styles.weightRow}>
                <TextInput
                  style={[styles.weightInput, { fontSize: r.fs.caption }]}
                  value={weights[ex.key] ?? ''}
                  onChangeText={v => handleWeightChange(ex.key, v)}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.steel}
                  maxLength={6}
                />
                <Text style={[styles.weightUnit, { fontSize: r.fs.caption }]}>KG</Text>
              </View>
            </View>
          );
        })}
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
    color:         colors.steel,
  },
  grid: {
    flexDirection: 'row',
    flexWrap:      'wrap',
  },
  card: {
    flexBasis:       '47%',
    flexGrow:        1,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     'rgba(255,255,255,0.08)',
    borderRadius:    8,
  },
  cardMain: {
    flex: 1,
  },
  exName: {
    fontFamily:   fonts.rajdhani,
    color:        colors.steelDk,
    marginBottom: 4,
  },
  muscle: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.accent,
    textTransform: 'uppercase',
    marginBottom:  8,
  },
  historyText: {
    fontFamily:    fonts.mono,
    color:         colors.steel,
    letterSpacing: 0.5,
    marginBottom:  10,
  },
  weightRow: {
    flexDirection:  'row',
    alignItems:     'center',
    borderTopWidth: 0.5,
    borderTopColor: 'rgba(255,255,255,0.06)',
    paddingTop:     8,
    gap:            6,
  },
  weightInput: {
    flex:          1,
    fontFamily:    fonts.mono,
    color:         colors.steelDk,
    letterSpacing: 1,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.15)',
    minWidth: 40,
  },
  weightUnit: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.steel,
  },
});
