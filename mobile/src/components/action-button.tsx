import { Host } from '@expo/ui';
import { Button, Text } from '@expo/ui/swift-ui';
import {
  accessibilityHint as hint,
  buttonStyle,
  controlSize,
  disabled as disabledModifier,
  frame,
} from '@expo/ui/swift-ui/modifiers';

type Props = {
  label: string;
  onPress: () => void;
  /** primary: filled, for the main action. secondary: tinted. plain: text only, for the alternative. */
  kind?: 'primary' | 'secondary' | 'plain';
  destructive?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
};

const STYLES = {
  primary: 'borderedProminent',
  secondary: 'bordered',
  plain: 'borderless',
} as const;

/** A full-width system button, drawn by iOS itself as in Apple's apps. */
export function ActionButton({
  label,
  onPress,
  kind = 'primary',
  destructive = false,
  disabled = false,
  accessibilityHint,
}: Props) {
  return (
    <Host matchContents={{ vertical: true }} style={{ alignSelf: 'stretch' }}>
      <Button
        onPress={onPress}
        role={destructive ? 'destructive' : undefined}
        modifiers={[
          buttonStyle(STYLES[kind]),
          controlSize('large'),
          disabledModifier(disabled),
          ...(accessibilityHint ? [hint(accessibilityHint)] : []),
        ]}
      >
        {/* Stretching the label (not the button) makes the button itself full width. */}
        <Text modifiers={[frame({ maxWidth: 10000 })]}>{label}</Text>
      </Button>
    </Host>
  );
}
