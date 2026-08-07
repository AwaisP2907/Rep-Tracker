import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { colors, fonts } from '../theme';

interface Props {
  count: number;
  size?: number;
}

export function RepCounter({ count, size = 72 }: Props) {
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (count > 0) {
      Animated.sequence([
        Animated.timing(scale, { toValue: 1.15, duration: 100, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 1,    duration: 150, useNativeDriver: true }),
      ]).start();
    }
  }, [count]);

  return (
    <View style={styles.container}>
      <Animated.Text style={[styles.number, { fontSize: size, lineHeight: size + 12, transform: [{ scale }] }]}>
        {count}
      </Animated.Text>
      <Text style={styles.label}>REPS</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
  },
  number: {
    fontFamily: fonts.orbitron,
    color:      colors.steelDk,
  },
  label: {
    fontFamily:    fonts.mono,
    fontSize:      14,
    letterSpacing: 3,
    color:         colors.steel,
    marginTop:     -8,
  },
});
