import { useReduceTransparency } from '@/hooks/use-reduce-transparency';
import { colors } from '@/theme/colors';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type Props = {
  label: string;
  /** Most buttons are words only, as in Apple's apps. */
  icon?: SymbolViewProps['name'];
  onPress: () => void;
  accessibilityHint?: string;
  disabled?: boolean;
  destructive?: boolean;
};

/** A pill button. It is Liquid Glass where the phone supports it and a plain fill where it does not. */
export function GlassButton({
  label,
  icon,
  onPress,
  accessibilityHint,
  disabled,
  destructive,
}: Props) {
  const solid = useReduceTransparency();
  const color = destructive ? colors.destructive : colors.label;
  const inner = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.inner, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      {icon ? <SymbolView name={icon} size={18} tintColor={color} accessible={false} /> : null}
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );

  // Without glass, or with Reduce Transparency on, a solid surface keeps the label readable.
  if (!isLiquidGlassAvailable() || solid) {
    return <View style={[styles.pill, { backgroundColor: colors.card }]}>{inner}</View>;
  }
  return (
    <GlassView style={styles.pill} glassEffectStyle="regular" isInteractive>
      {inner}
    </GlassView>
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: 28, overflow: 'hidden' },
  inner: {
    minHeight: 52,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  label: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
});
