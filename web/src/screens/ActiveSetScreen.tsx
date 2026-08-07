import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { RepCounter } from '../components/RepCounter';
import { Oscilloscope } from '../components/Oscilloscope';
import { ConnectionPill } from '../components/ConnectionPill';
import { EXERCISE_MAP, type ExerciseKey } from '../lib/exercises';
import { colors, fonts } from '../theme';
import { useResponsive } from '../theme/responsive';
import type { ConnectionStatus } from '../hooks/useBluetooth';

interface Props {
  exerciseKey:   ExerciseKey | null;
  setNumber:     number;
  repCount:      number;
  peakVel:       number;
  avgRange:      number;
  axisBuffer:    number[];
  bleStatus:     ConnectionStatus;
  statusMessage: string;
  onEndSet:      () => void;
}

export function ActiveSetScreen({
  exerciseKey,
  setNumber,
  repCount,
  peakVel,
  avgRange,
  axisBuffer,
  bleStatus,
  statusMessage,
  onEndSet,
}: Props) {
  const r = useResponsive();
  const [showOscilloscope, setShowOscilloscope] = useState(false);
  const [canvasHeight,    setCanvasHeight]    = useState(280);
  const [overlay, setOverlay] = useState<'countdown' | 'calibrating' | null>(null);

  useEffect(() => {
    if (statusMessage === 'Countdown started') {
      setOverlay('countdown');
    } else if (statusMessage === 'Set started') {
      setOverlay('calibrating');
      const t = setTimeout(() => setOverlay(null), 2000);
      return () => clearTimeout(t);
    }
  }, [statusMessage]);

  const exercise = exerciseKey ? EXERCISE_MAP[exerciseKey] : null;

  function handleEndSet() {
    if (repCount === 0) {
      Alert.alert(
        'No reps recorded',
        'End this set anyway?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'End Set', style: 'destructive', onPress: () => { onEndSet(); } },
        ]
      );
    } else {
      onEndSet();
    }
  }

  const axisLabel = exercise
    ? `${exercise.axis}-AXIS · ANGULAR VELOCITY`
    : 'ANGULAR VELOCITY';

  const counterSize = Math.round(120 * r.s);

  return (
    <View style={styles.root}>
      {overlay !== null && (
        <View style={styles.overlay}>
          <Text style={[styles.overlayText, { fontSize: r.fs.title }]}>
            {overlay === 'calibrating' ? 'CALIBRATING…' : 'GET READY'}
          </Text>
        </View>
      )}

      {/* Top strip */}
      <View style={[styles.topStrip, { marginBottom: r.sp.sm }]}>
        <Text style={[styles.setNum, { fontSize: r.fs.section }]}>SET {setNumber}</Text>
        <Text style={[styles.exName, { fontSize: r.fs.heading }]}>{exercise?.name ?? '—'}</Text>
        <ConnectionPill status={bleStatus} />
      </View>

      {/* Signal lost banner */}
      {bleStatus === 'lost' && (
        <View style={[styles.signalLostBanner, { marginBottom: r.sp.sm }]}>
          <Text style={[styles.signalLostText, { fontSize: r.fs.caption }]}>SIGNAL LOST — RECONNECTING</Text>
        </View>
      )}

      {/* Two-column body */}
      <View style={[styles.body, { gap: r.sp.lg, marginTop: r.sp.sm }]}>
        {/* Left column: counter + stats + button */}
        <View style={styles.leftCol}>
          <View style={[styles.counterWrap, { paddingVertical: r.sp.xl }]}>
            <RepCounter count={repCount} size={counterSize} />
          </View>

          <View style={[styles.statsStack, { gap: r.sp.sm, marginBottom: r.sp.md }]}>
            <View style={[styles.statCard, { padding: r.card.pad }]}>
              <View style={styles.topAccentBar} />
              <Text style={[styles.statLabel, { fontSize: r.fs.caption }]}>PEAK VEL</Text>
              <Text style={[styles.statValue, { fontSize: r.fs.display }]}>{peakVel.toFixed(1)}</Text>
              <Text style={[styles.statUnit, { fontSize: r.fs.caption }]}>°/s</Text>
            </View>
            <View style={[styles.statCard, { padding: r.card.pad }]}>
              <View style={styles.topAccentBar} />
              <Text style={[styles.statLabel, { fontSize: r.fs.caption }]}>AVG RANGE</Text>
              <Text style={[styles.statValue, { fontSize: r.fs.display }]}>{avgRange.toFixed(1)}</Text>
              <Text style={[styles.statUnit, { fontSize: r.fs.caption }]}>°</Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.endBtn, { paddingVertical: r.btn.py }]}
            onPress={handleEndSet}
          >
            <Text style={[styles.endBtnText, { fontSize: r.btn.fontSize }]}>END SET</Text>
          </TouchableOpacity>
        </View>

        {/* Right column: signal graph panel (sibling of left col) + toggle */}
        <View style={styles.rightCol}>
          {showOscilloscope && (
            <View style={styles.graphPanel}>
              <View style={styles.graphAccentBar} />
              <View style={[styles.graphHeader, { paddingHorizontal: r.card.pad, paddingVertical: r.sp.sm }]}>
                <Text style={[styles.graphLabel, { fontSize: r.fs.caption }]}>{axisLabel}</Text>
                {bleStatus === 'connected' && (
                  <View style={styles.graphLiveRow}>
                    <View style={styles.graphLiveDot} />
                    <Text style={[styles.graphLiveText, { fontSize: r.fs.caption }]}>LIVE</Text>
                  </View>
                )}
              </View>
              <View
                style={styles.graphCanvasArea}
                onLayout={e => setCanvasHeight(Math.max(e.nativeEvent.layout.height, 80))}
              >
                <Oscilloscope
                  buffer={axisBuffer}
                  live={bleStatus === 'connected'}
                  height={canvasHeight}
                  showHeader={false}
                />
              </View>
            </View>
          )}
          <TouchableOpacity
            style={[styles.toggleBtn, { paddingVertical: r.btn.py, marginTop: showOscilloscope ? r.sp.sm : 0 }]}
            onPress={() => setShowOscilloscope(v => !v)}
            activeOpacity={0.7}
          >
            <Text style={[styles.toggleBtnText, { fontSize: r.btn.fontSize }]}>
              {showOscilloscope ? 'HIDE SIGNAL' : 'SHOW SIGNAL'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topStrip: {
    flexDirection:  'row',
    alignItems:     'center',
    justifyContent: 'space-between',
  },
  setNum: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  exName: {
    fontFamily: fonts.rajdhani,
    color:      colors.steelDk,
  },
  signalLostBanner: {
    backgroundColor: '#EF4444',
    paddingVertical: 6,
    alignItems:      'center',
  },
  signalLostText: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.white,
  },
  body: {
    flex:          1,
    flexDirection: 'row',
  },
  leftCol: {
    flex: 1,
  },
  counterWrap: {
    alignItems:     'center',
    justifyContent: 'center',
  },
  statsStack: {},
  rightCol: {
    flex:          1,
    flexDirection: 'column',
  },
  graphPanel: {
    flex:            1,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
    overflow:        'hidden',
  },
  graphAccentBar: {
    width:           '100%',
    height:          2,
    backgroundColor: '#00E5FF',
  },
  graphHeader: {
    flexDirection:  'row',
    justifyContent: 'space-between',
    alignItems:     'center',
  },
  graphLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.steel,
  },
  graphLiveRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           4,
  },
  graphLiveDot: {
    width:           7,
    height:          7,
    borderRadius:    3.5,
    backgroundColor: '#22C55E',
  },
  graphLiveText: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         '#22C55E',
  },
  graphCanvasArea: {
    flex:            1,
    backgroundColor: colors.bg3,
  },
  statCard: {
    alignItems:      'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth:     0.5,
    borderColor:     colors.border,
    borderRadius:    8,
  },
  topAccentBar: {
    width:           '100%',
    height:          2,
    backgroundColor: colors.accent,
    marginBottom:    8,
  },
  statLabel: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.steel,
    marginBottom:  4,
  },
  statValue: {
    fontFamily: fonts.orbitron,
    color:      colors.steelDk,
  },
  statUnit: {
    fontFamily:    fonts.mono,
    letterSpacing: 1,
    color:         colors.steel,
  },
  endBtn: {
    borderWidth:  1,
    borderColor:  colors.accent,
    alignItems:   'center',
    width:        '100%',
  },
  endBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.accent,
  },
  toggleBtn: {
    borderWidth:  1,
    borderColor:  colors.steel,
    alignItems:   'center',
    width:        '100%',
  },
  toggleBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 3,
    color:         colors.steel,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(12,35,64,0.88)',
    alignItems:      'center',
    justifyContent:  'center',
    zIndex:          20,
  },
  overlayText: {
    fontFamily:    fonts.mono,
    letterSpacing: 5,
    color:         colors.accent,
  },
});
