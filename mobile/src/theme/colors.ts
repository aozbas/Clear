import { Color } from 'expo-router';

/**
 * Only system colors, so everything follows light mode, dark mode and the accessibility settings
 * automatically. Never put a hard-coded black or white in a screen.
 */
export const colors = {
  label: Color.ios.label,
  secondaryLabel: Color.ios.secondaryLabel,
  tertiaryLabel: Color.ios.tertiaryLabel,
  background: Color.ios.systemGroupedBackground,
  card: Color.ios.secondarySystemGroupedBackground,
  fill: Color.ios.secondarySystemFill,
  separator: Color.ios.separator,
  tint: Color.ios.systemBlue,
  destructive: Color.ios.systemRed,
  focus: Color.ios.systemYellow,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
