import { useWindowDimensions } from 'react-native';

export function useResponsive() {
  const { width } = useWindowDimensions();
  // Normalise to 1440px baseline. Clamp: 0.75 (1080px) to 2.0 (2880px+)
  const s = Math.max(0.75, Math.min(2.0, width / 1440));

  return {
    s,
    fs: {
      hero:    Math.round(80  * s),  // stat numbers, rep counter
      display: Math.round(36  * s),  // workout/set summary large values
      title:   Math.round(26  * s),  // screen titles, wordmark
      heading: Math.round(22  * s),  // card headings, exercise names
      section: Math.round(17  * s),  // section labels, sub-headings
      body:    Math.round(16  * s),  // list text, session rows
      caption: Math.round(14  * s),  // labels under numbers, muted text
    },
    sp: {
      xs: Math.round(4  * s),
      sm: Math.round(10 * s),
      md: Math.round(20 * s),
      lg: Math.round(32 * s),
      xl: Math.round(48 * s),
    },
    card: {
      pad:       Math.round(28 * s),
      minHeight: Math.round(160 * s),
      gap:       Math.round(20 * s),
    },
    btn: {
      py:       Math.round(18 * s),
      fontSize: Math.round(15 * s),
    },
    topbar:  Math.round(60 * s),
    sidebar: 240,
  };
}
