/**
 * CutCornerCardMeasured — single bottom-right corner clipped at ~11px.
 * Uses onLayout + react-native-svg Polygon for the border.
 */

import React, { useState } from 'react';
import { View, StyleSheet, type ViewStyle } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
import { colors } from '../theme';

interface Props {
  children:     React.ReactNode;
  style?:       ViewStyle;
  borderColor?: string;
  bg?:          string;
  clip?:        number;
}

export function CutCornerCardMeasured({
  children,
  style,
  borderColor = colors.border,
  bg          = colors.bg2,
  clip        = 11,
}: Props) {
  const [size, setSize] = useState({ w: 0, h: 0 });

  return (
    <View
      style={[styles.wrapper, { backgroundColor: bg }, style]}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        setSize({ w: width, h: height });
      }}
    >
      {children}

      {size.w > 0 && (() => {
        const effectiveClip = Math.max(clip, Math.round(size.w * 0.025));
        return (
        <Svg
          width={size.w}
          height={size.h}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Polygon
            points={[
              `0,0`,
              `${size.w},0`,
              `${size.w},${size.h - effectiveClip}`,
              `${size.w - effectiveClip},${size.h}`,
              `0,${size.h}`,
            ].join(' ')}
            fill="none"
            stroke={borderColor}
            strokeWidth={1}
          />
        </Svg>
        );
      })()}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    overflow: 'hidden',
    padding:  12,
  },
});
