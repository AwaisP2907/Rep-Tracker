import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Oscilloscope } from '../components/Oscilloscope';
import { VBTSummaryCard } from '../components/VBTSummaryCard';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';
import type { ExerciseKey } from '../lib/exercises';
import type { VBTAnalysis } from '../lib/protocol';

const ANALYZE_URL = 'http://localhost:9766/analyze_set';

interface Props {
  setNumber:          number;
  reps:               number;
  peakVel:            number;
  avgRange:           number;
  axisData:           number[];
  repPeaks:           number[];
  weightKg:           number | null;
  exerciseKey:        ExerciseKey | null;
  onAnalysisComplete: (analysis: VBTAnalysis) => void;
  onNextSet:          () => void;
  onEndWorkout:       () => void;
}

export function SetSummaryScreen({
  setNumber,
  reps,
  peakVel,
  avgRange,
  axisData,
  repPeaks,
  weightKg,
  exerciseKey,
  onAnalysisComplete,
  onNextSet,
  onEndWorkout,
}: Props) {
  const r = useResponsive();
  const [showOscilloscope, setShowOscilloscope] = useState(false);
  const [vbtStatus,   setVbtStatus]   = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [vbtAnalysis, setVbtAnalysis] = useState<VBTAnalysis | null>(null);
  const [vbtError,    setVbtError]    = useState<string | null>(null);

  async function handleAnalyze() {
    if (repPeaks.length < 2) {
      setVbtStatus('error');
      setVbtError('Not enough reps to analyze (need at least 2).');
      return;
    }
    setVbtStatus('loading');
    try {
      const res = await fetch(ANALYZE_URL, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          exercise_key: exerciseKey ?? 'UNKNOWN',
          weight_kg:    weightKg,
          rep_peaks:    repPeaks,
        }),
      });
      if (!res.ok) throw new Error(`Bridge returned ${res.status}`);
      const data: VBTAnalysis = await res.json();
      setVbtAnalysis(data);
      setVbtStatus('done');
      onAnalysisComplete(data);
    } catch (err) {
      console.warn('[VBT] analyze failed:', err);
      setVbtStatus('error');
      setVbtError('Could not reach bridge. Is it running?');
    }
  }

  return (
    <View style={styles.root}>
      {/* Header */}
      <View style={[styles.header, { marginBottom: r.sp.lg }]}>
        <Text style={[styles.complete, { fontSize: r.fs.section }]}>SET COMPLETE</Text>
        <Text style={[styles.setNum, { fontSize: r.fs.caption }]}>SET {setNumber}</Text>
      </View>

      {/* Existing stats — unchanged */}
      <View style={[styles.statsRow, { gap: r.card.gap, marginBottom: r.sp.lg }]}>
        <MetricCard value={reps.toString()}     label="REPS"        r={r} />
        <MetricCard value={peakVel.toFixed(1)}  label="PEAK °/s"    r={r} />
        <MetricCard value={avgRange.toFixed(1)} label="AVG RANGE °" r={r} />
      </View>

      {/* VBT analysis card — slots in below stats */}
      <View style={{ marginBottom: r.sp.lg }}>
        <VBTSummaryCard
          status={vbtStatus}
          analysis={vbtAnalysis}
          error={vbtError}
          onAnalyze={handleAnalyze}
        />
      </View>

      {/* Oscilloscope toggle */}
      <TouchableOpacity
        style={[styles.toggleBtn, { paddingVertical: r.sp.sm, paddingHorizontal: r.sp.md, marginBottom: r.sp.sm }]}
        onPress={() => setShowOscilloscope(v => !v)}
        activeOpacity={0.7}
      >
        <Text style={[styles.toggleBtnText, { fontSize: r.fs.caption }]}>
          {showOscilloscope ? 'HIDE RECORDING' : 'SHOW RECORDING'}
        </Text>
      </TouchableOpacity>

      {showOscilloscope && (
        <Oscilloscope
          buffer={axisData}
          live={false}
          axisLabel="FULL SET · ANGULAR VELOCITY"
          height={180}
        />
      )}

      {/* Actions — stay at bottom, unchanged */}
      <View style={[styles.actions, { gap: r.card.gap, marginTop: r.sp.xl }]}>
        <TouchableOpacity
          style={[styles.nextBtn, { paddingVertical: r.btn.py }]}
          onPress={onNextSet}
        >
          <Text style={[styles.nextBtnText, { fontSize: r.btn.fontSize }]}>NEXT SET</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.endBtn, { paddingVertical: r.btn.py }]}
          onPress={onEndWorkout}
        >
          <Text style={[styles.endBtnText, { fontSize: r.btn.fontSize }]}>END WORKOUT</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

type R = ReturnType<typeof useResponsive>;

function MetricCard({ value, label, r }: { value: string; label: string; r: R }) {
  return (
    <View style={[styles.metric, { padding: r.card.pad, minHeight: Math.round(r.card.minHeight * 0.7) }]}>
      <Text style={[styles.metricValue, { fontSize: r.fs.display }]}>{value}</Text>
      <Text style={[styles.metricLabel, { fontSize: r.fs.caption }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {},
  complete: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.accent,
  },
  setNum: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
    marginTop:     4,
  },
  statsRow: {
    flexDirection: 'row',
  },
  metric: {
    flex:            1,
    alignItems:      'center',
    justifyContent:  'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
  },
  metricValue: {
    fontFamily: fonts.orbitron,
    color:      colors.steelDk,
  },
  metricLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
    marginTop:     6,
    textAlign:     'center',
  },
  toggleBtn: {
    borderWidth:  1,
    borderColor:  colors.steel,
    alignSelf:    'flex-start',
  },
  toggleBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  actions: {
    flexDirection: 'row',
  },
  nextBtn: {
    flex:            1,
    backgroundColor: colors.accent,
    alignItems:      'center',
  },
  nextBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         '#0C2340',
  },
  endBtn: {
    flex:        1,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems:  'center',
  },
  endBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.accent,
  },
});
