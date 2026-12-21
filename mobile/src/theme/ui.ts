import { colors } from '@/theme/colors';
import type { Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';

type StackOptions = NonNullable<ComponentProps<typeof Stack>['screenOptions']>;

/** Shared navigation style with large titles and transparent headers. */
export const largeTitleStack: StackOptions = {
  headerLargeTitleEnabled: true,
  headerTransparent: true,
  headerShadowVisible: false,
  headerLargeTitleShadowVisible: false,
  headerLargeStyle: { backgroundColor: 'transparent' },
  headerBlurEffect: 'none',
  headerBackButtonDisplayMode: 'minimal',
  contentStyle: { backgroundColor: colors.background },
};

/** The floating tab bar is about this tall above the bottom safe area. */
export const TAB_BAR_HEIGHT = 56;

export const text = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '700', color: colors.label },
  body: { fontSize: 16, lineHeight: 22, color: colors.secondaryLabel },
  caption: { fontSize: 13, lineHeight: 18, color: colors.secondaryLabel },
  eyebrow: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    color: colors.secondaryLabel,
  },
});

export const layout = StyleSheet.create({
  content: { padding: 16, gap: 16 },
  card: {
    padding: 16,
    gap: 8,
    borderRadius: 22,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  buttons: { gap: 12 },
});
