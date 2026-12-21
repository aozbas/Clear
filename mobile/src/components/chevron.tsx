import { colors } from '@/theme/colors';
import { SymbolView } from 'expo-symbols';

/** The small grey arrow at the end of a row that opens another page. */
export function Chevron() {
  return (
    <SymbolView
      name="chevron.right"
      size={13}
      weight="semibold"
      tintColor={colors.tertiaryLabel}
      style={{ width: 13, height: 13 }}
      accessible={false}
    />
  );
}
