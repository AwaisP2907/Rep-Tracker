/**
 * VBTSummaryCard — on-demand velocity-based training analysis.
 *
 * States:
 *   idle    — shows "ANALYZE SET" button
 *   loading — pulsing "ANALYZING…" label (same card footprint)
 *   done    — expands to show stimulus class, velocity loss, RIR, coaching note
 *   error   — muted inline message, user can still proceed
 */

import React, { useEffect, useRef } from 'react';
import {
  View, Text, TouchableOpacity,
  StyleSheet, Animated,
} from 'react-native';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';
import type { VBTAnalysis } from '../lib/protocol';

// ── Stimulus class → theme color mapping ─────────────────────────────
// Maps to existing theme tokens only — no new colors introduced.
const STIMULUS_COLOR: Record<VBTAnalysis['stimulus_class'], string> = {
  strength:    '#60A5FA',           // blue  — power / low fatigue
  hypertrophy: colors.accent,       // amber — sweet spot
  endurance:   colors.accent2,      // green — metabolic
  failure:     '#EF4444',           // red   — already in sidebar status dot
};

const STIMULUS_LABEL: Record<VBTAnalysis['stimulus_class'], string> = {
  strength:    'STRENGTH',
  hypertrophy: 'HYPERTROPHY',
  endurance:   'ENDURANCE',
  failure:     'FAILURE',
};

// ── Props ─────────────────────────────────────────────────────────────
interface Props {
  status:    'idle' | 'loading' | 'done' | 'error';
  analysis:  VBTAnalysis | null;
  error:     string | null;
  onAnalyze: () => void;
}

// ── Component ─────────────────────────────────────────────────────────
export function VBTSummaryCard({ status, analysis, error, onAnalyze }: Props) {
  const r     = useResponsive();
  const pulse = useRef(new Animated.Value(1)).current;

  // Pulse animation while loading — reuse same Animated pattern as RepCounter
  useEffect(() => {
    if (status !== 'loading') {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.35, duration: 600, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1,    duration: 600, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [status]);

  return (
    <View style={[styles.card, { padding: r.card.pad }]}>
      {status === 'idle' && (
        <TouchableOpacity
          style={styles.analyzeBtn}
          onPress={onAnalyze}
          activeOpacity={0.7}
        >
          <Text style={[styles.analyzeBtnText, { fontSize: r.btn.fontSize }]}>
            ANALYZE SET
          </Text>
        </TouchableOpacity>
      )}

      {status === 'loading' && (
        <Animated.Text style={[styles.loadingText, { fontSize: r.fs.caption, opacity: pulse }]}>
          ANALYZING…
        </Animated.Text>
      )}

      {status === 'error' && (
        <Text style={[styles.errorText, { fontSize: r.fs.caption }]}>
          {error ?? 'Analysis unavailable'}
        </Text>
      )}

      {status === 'done' && analysis && (
        <View style={styles.result}>
          {/* Row 1: badge + loss% + RIR */}
          <View style={[styles.resultRow, { marginBottom: r.sp.sm }]}>
            <View style={[styles.badge, { backgroundColor: `${STIMULUS_COLOR[analysis.stimulus_class]}20`, borderColor: STIMULUS_COLOR[analysis.stimulus_class] }]}>
              <Text style={[styles.badgeText, { fontSize: r.fs.caption, color: STIMULUS_COLOR[analysis.stimulus_class] }]}>
                {STIMULUS_LABEL[analysis.stimulus_class]}
              </Text>
            </View>

            <View style={styles.metrics}>
              <Text style={[styles.metricLabel, { fontSize: r.fs.caption }]}>VEL LOSS</Text>
              <Text style={[styles.metricValue, { fontSize: r.fs.section }]}>
                {analysis.velocity_loss_pct.toFixed(1)}
                <Text style={[styles.metricUnit, { fontSize: r.fs.caption }]}>%</Text>
              </Text>
            </View>

            <View style={styles.metrics}>
              <Text style={[styles.metricLabel, { fontSize: r.fs.caption }]}>RIR</Text>
              <Text style={[styles.metricValue, { fontSize: r.fs.section }]}>
                ~{analysis.estimated_rir}
              </Text>
            </View>
          </View>

          {/* Velocity-loss bar */}
          <View style={[styles.barTrack, { marginBottom: r.sp.sm }]}>
            <View
              style={[
                styles.barFill,
                {
                  width:           `${Math.min(analysis.velocity_loss_pct / 40 * 100, 100)}%`,
                  backgroundColor: STIMULUS_COLOR[analysis.stimulus_class],
                },
              ]}
            />
          </View>

          {/* Divider */}
          <View style={[styles.divider, { marginBottom: r.sp.sm }]} />

          {/* Coaching note */}
          <Text style={[styles.coachingNote, { fontSize: r.fs.caption }]}>
            {analysis.coaching_note}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
  },
  // ── Idle ────────────────────────────────────────────────────────────
  analyzeBtn: {
    borderWidth:  1,
    borderColor:  colors.steel,
    alignSelf:    'flex-start',
    paddingVertical:   8,
    paddingHorizontal: 16,
  },
  analyzeBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steel,
  },
  // ── Loading ─────────────────────────────────────────────────────────
  loadingText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steel,
    paddingVertical: 8,
  },
  // ── Error ───────────────────────────────────────────────────────────
  errorText: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
    paddingVertical: 8,
  },
  // ── Done ────────────────────────────────────────────────────────────
  result: {},
  resultRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           16,
  },
  badge: {
    borderWidth:       1,
    paddingVertical:   4,
    paddingHorizontal: 10,
  },
  badgeText: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
  },
  metrics: {
    alignItems: 'center',
  },
  metricLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.steel,
    marginBottom:  2,
  },
  metricValue: {
    fontFamily: fonts.orbitron,
    color:      colors.steelDk,
  },
  metricUnit: {
    fontFamily: fonts.mono,
    color:      colors.steel,
  },
  barTrack: {
    height:          3,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow:        'hidden',
  },
  barFill: {
    height: '100%',
    opacity: 0.85,
  },
  divider: {
    height:          0.5,
    backgroundColor: colors.border,
  },
  coachingNote: {
    fontFamily:  fonts.rajdhaniReg,
    color:       colors.steel,
    lineHeight:  20,
    fontStyle:   'italic',
  },
});
