import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { colors, fonts } from '../theme';
import type { ConnectionStatus } from '../hooks/useBluetooth';

interface Props {
  status: ConnectionStatus;
}

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connected:    'CONNECTED',
  disconnected: 'NO SIGNAL',
  scanning:     'SCANNING',
  connecting:   'CONNECTING',
  lost:         'SIGNAL LOST',
};

const STATUS_COLOR: Record<ConnectionStatus, string> = {
  connected:    '#22C55E',
  disconnected: colors.steel,
  scanning:     colors.accent2,
  connecting:   colors.accent2,
  lost:         '#EF4444',
};

export function ConnectionPill({ status }: Props) {
  const opacity = useRef(new Animated.Value(1)).current;
  const loopRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (loopRef.current) {
      loopRef.current.stop();
      loopRef.current = null;
    }

    if (status === 'connected') {
      loopRef.current = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 0.3, duration: 750, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 1,   duration: 750, useNativeDriver: true }),
        ])
      );
      loopRef.current.start();
    } else {
      opacity.setValue(1);
    }

    return () => { loopRef.current?.stop(); };
  }, [status]);

  const dotColor = STATUS_COLOR[status];
  const label    = STATUS_LABEL[status];

  return (
    <View style={styles.pill}>
      <Animated.View style={[styles.dot, { backgroundColor: dotColor, opacity }]} />
      <Text style={[styles.label, { color: dotColor }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               6,
    paddingVertical:   4,
    paddingHorizontal: 10,
    borderWidth:       1,
    borderColor:       colors.border,
    backgroundColor:   colors.bg2,
  },
  dot: {
    width:        8,
    height:       8,
    borderRadius: 4,
  },
  label: {
    fontFamily:    fonts.mono,
    fontSize:      13,
    letterSpacing: 1.5,
  },
});
