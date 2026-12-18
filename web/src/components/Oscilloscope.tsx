/**
 * Oscilloscope: scrolling waveform using HTML Canvas via useRef/useEffect.
 * Works on web (React Native Web) and native.
 * No Skia dependency.
 */

import React, { useRef, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { colors, fonts } from '../theme';

interface Props {
  buffer:      number[];   // axis readings in °/s
  axisLabel?:  string;
  height?:     number;
  maxVal?:     number;     // kept for API compat, no longer used (auto-ranging)
  live?:       boolean;
  showHeader?: boolean;    // false = embedded in parent panel, no own border/bg/header
}

export function Oscilloscope({
  buffer,
  axisLabel  = 'PRINCIPAL AXIS · ANGULAR VELOCITY',
  height     = 160,
  live       = true,
  showHeader = true,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef    = useRef<number>(0);
  const bufRef    = useRef(buffer);
  bufRef.current  = buffer;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) { rafRef.current = requestAnimationFrame(draw); return; }
    const ctx = canvas.getContext('2d');
    if (!ctx)    { rafRef.current = requestAnimationFrame(draw); return; }

    const W   = canvas.width;
    const H   = canvas.height;
    const buf = bufRef.current;

    // Clear to transparent so the container background shows through
    ctx.clearRect(0, 0, W, H);

    // Grid lines
    ctx.strokeStyle = colors.border;
    ctx.lineWidth   = 0.5;
    [0.25, 0.5, 0.75].forEach(frac => {
      ctx.beginPath();
      ctx.moveTo(0, H * frac);
      ctx.lineTo(W, H * frac);
      ctx.stroke();
    });

    if (buf.length < 2) {
      rafRef.current = requestAnimationFrame(draw);
      return;
    }

    // Auto-range Y so peaks fill the graph height
    const mid    = H / 2;
    const xStep  = W / (buf.length - 1);
    const peak   = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 10); // min 10 °/s floor
    const yScale = (H * 0.45) / (peak * 1.1); // 10% headroom

    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth   = 2;
    ctx.lineJoin    = 'round';
    ctx.beginPath();
    buf.forEach((val, i) => {
      const x = i * xStep;
      const y = mid - val * yScale;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();

    rafRef.current = requestAnimationFrame(draw);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    rafRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw]);

  if (Platform.OS !== 'web') {
    return <View style={{ height }} />;
  }

  return (
    <View style={showHeader ? styles.container : undefined}>
      {showHeader && (
        <View style={styles.header}>
          <Text style={styles.axisLabel}>{axisLabel}</Text>
          {live && (
            <View style={styles.liveRow}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          )}
        </View>
      )}
      {/* @ts-ignore, canvas is a valid web element via React Native Web */}
      <canvas
        ref={canvasRef}
        width={1400}
        height={height}
        style={{ width: '100%', height, display: 'block' }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.bg3,
    borderWidth:     1,
    borderColor:     colors.border,
  },
  header: {
    flexDirection:     'row',
    justifyContent:    'space-between',
    alignItems:        'center',
    paddingHorizontal: 10,
    paddingVertical:   5,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  axisLabel: {
    fontFamily:    fonts.mono,
    fontSize:      13,
    letterSpacing: 1,
    color:         colors.steel,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems:    'center',
    gap:           6,
  },
  liveDot: {
    width:           7,
    height:          7,
    borderRadius:    3.5,
    backgroundColor: '#22C55E',
  },
  liveText: {
    fontFamily:    fonts.mono,
    fontSize:      13,
    letterSpacing: 1,
    color:         '#22C55E',
  },
});
