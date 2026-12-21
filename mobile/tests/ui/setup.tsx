/**
 * UI tests render app screens in Jest with mocks for native modules.
 * Each mock loads its dependencies inside its factory so Jest can hoist the declaration.
 */

import { Platform, type ViewProps } from 'react-native';

// Default to iOS 26. Tests can override the version to exercise older iOS fallbacks.
Object.defineProperty(Platform, 'Version', { value: '26.0', writable: true, configurable: true });

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('expo-router', () => require('./mocks/expo-router'));

jest.mock('expo-glass-effect', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    // Marked so tests can tell glass from a solid fallback.
    GlassView: ({ children, style }: { children?: unknown; style?: unknown }) =>
      React.createElement(View, { style, testID: 'glass' }, children),
    isLiquidGlassAvailable: () => true,
  };
});

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));

jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    // The image's address is kept as nativeID so tests can check which file is on screen.
    Image: ({
      accessible,
      accessibilityLabel,
      accessibilityRole,
      source,
      enforceEarlyResizing,
      autoplay,
      onError,
    }: ViewProps & {
      source?: { uri?: string };
      enforceEarlyResizing?: boolean;
      autoplay?: boolean;
      onError?: () => void;
    }) =>
      React.createElement(View, {
        accessible,
        accessibilityLabel,
        accessibilityRole,
        nativeID: source?.uri,
        testID: source?.uri,
        enforceEarlyResizing,
        autoplay,
        onError,
      }),
  };
});

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(() => Promise.resolve()),
  impactAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy', Soft: 'soft' },
}));

// The built-in camera. Tests set the permission with setCameraPermission and the shutter's result
// with takePicture; onCameraReady fires as soon as the camera is shown.
jest.mock('expo-camera', () => require('./mocks/expo-camera'));

require('react-native-gesture-handler/jestSetup');
// Pinch and tap cannot be performed in these tests, so the gesture area just shows what it wraps.
jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureDetector: ({ children }: { children: unknown }) => children,
}));
// Reanimated 4 cannot start its native worklet engine in Jest, and its own mock loads the engine
// anyway, so a small stand-in covers the few pieces the app uses.
jest.mock('react-native-reanimated', () => require('./mocks/reanimated'));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

// Expo UI draws real SwiftUI, which these tests cannot run; plain views stand in with the same roles.
type MockModifier = { name: string; value?: unknown };
jest.mock('@expo/ui/swift-ui/modifiers', () => ({
  buttonStyle: (value: string) => ({ name: 'buttonStyle', value }),
  controlSize: () => ({ name: 'controlSize' }),
  frame: () => ({ name: 'frame' }),
  accessibilityHint: (value: string) => ({ name: 'hint', value }),
  font: () => ({ name: 'font' }),
  disabled: (value?: boolean) => ({ name: 'disabled', value }),
  accessibilityAddTraits: (value: string[]) => ({ name: 'traits', value }),
  accessibilityElement: () => ({ name: 'element' }),
  contentShape: (_shape: unknown, kind?: string) => ({ name: 'contentShape', value: kind }),
  shapes: { roundedRectangle: () => ({ shape: 'roundedRectangle' }) },
}));
jest.mock('@expo/ui', () => {
  const { Pressable, Text, View } = jest.requireActual('react-native');
  const has = (modifiers: MockModifier[] | undefined, name: string, value?: unknown) =>
    (modifiers ?? []).some(
      (m) =>
        m.name === name &&
        (value === undefined ||
          m.value === value ||
          (Array.isArray(m.value) && m.value.includes(value))),
    );
  type MockProps = { children?: unknown; modifiers?: MockModifier[]; testID?: string };
  const passThrough = ({ children }: MockProps) => <View>{children}</View>;
  const FieldGroup = Object.assign(passThrough, {
    Section: ({ title, children }: MockProps & { title?: string }) => (
      <View>
        {title ? <Text accessibilityRole="header">{title}</Text> : null}
        {children}
      </View>
    ),
  });
  const UiText = ({ children, modifiers }: MockProps) => (
    <Text accessibilityRole={has(modifiers, 'traits', 'isHeader') ? 'header' : undefined}>
      {children}
    </Text>
  );
  const Row = ({ children, modifiers }: MockProps) => (
    <View accessible={has(modifiers, 'element')}>{children}</View>
  );
  const ListItem = ({
    children,
    onPress,
    trailing,
    testID,
    modifiers,
  }: MockProps & { onPress?: () => void; trailing?: unknown }) => (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={has(modifiers, 'disabled', true)}
      testID={testID}
    >
      {typeof children === 'string' ? <Text>{children}</Text> : children}
      {trailing}
    </Pressable>
  );
  return {
    Host: passThrough,
    Column: passThrough,
    Spacer: () => null,
    Row,
    Text: UiText,
    FieldGroup,
    ListItem,
  };
});

// On a phone, subscribing to app-state changes returns a handle to unsubscribe; the test runtime returns none.
{
  const { AppState } = jest.requireActual('react-native');
  AppState.addEventListener = () => ({ remove: () => undefined });
}

// SwiftUI pieces used directly: the empty-state view and plain buttons.
jest.mock('@expo/ui/swift-ui', () => {
  const { Pressable, Text, View } = jest.requireActual('react-native');
  type MockButtonProps = {
    label?: string;
    onPress?: () => void;
    role?: string;
    modifiers?: { name: string; value?: unknown }[];
    children?: { props?: { children?: unknown } };
  };
  // The label is either the label prop or the text of a child <Text>.
  const Button = ({ label, onPress, modifiers, children }: MockButtonProps) => {
    const name = label ?? String(children?.props?.children ?? '');
    const has = (n: string) => (modifiers ?? []).some((m) => m.name === n);
    const off = (modifiers ?? []).some((m) => m.name === 'disabled' && m.value === true);
    const hint = (modifiers ?? []).find((m) => m.name === 'hint')?.value as string | undefined;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityHint={has('hint') ? hint : undefined}
        accessibilityState={{ disabled: off }}
        onPress={onPress}
        disabled={off}
      >
        <Text>{name}</Text>
      </Pressable>
    );
  };
  const SwiftText = ({ children }: { children?: unknown }) => <Text>{children}</Text>;
  const ContentUnavailableView = ({
    title,
    description,
    actions,
  }: {
    title?: string;
    description?: string;
    actions?: unknown;
  }) => (
    <View testID="content-unavailable">
      <Text accessibilityRole="header">{title}</Text>
      <Text>{description}</Text>
      {actions}
    </View>
  );
  // The long-press menu: its items are listed as "Menu: <label>" buttons next to the card.
  const { Children, cloneElement, isValidElement } = jest.requireActual('react');
  const passThrough = ({ children }: { children?: unknown }) => <View>{children}</View>;
  const Trigger = ({ children }: { children?: unknown }) => <View>{children}</View>;
  const Items = ({ children }: { children?: unknown }) => (
    <View>
      {Children.map(children, (child: unknown) =>
        isValidElement(child)
          ? cloneElement(child as never, {
              label: `Menu: ${(child as { props: { label?: string } }).props.label}`,
            })
          : child,
      )}
    </View>
  );
  // Like SwiftUI, the menu shows nothing that is not inside its Trigger or Items.
  const Menu = ({ children }: { children?: unknown }) => (
    <View>
      {Children.toArray(children).filter(
        (child: unknown) =>
          isValidElement(child) &&
          [Trigger, Items].includes((child as { type: typeof Trigger }).type),
      )}
    </View>
  );
  const ContextMenu = Object.assign(Menu, { Trigger, Items });
  return {
    Button,
    ContentUnavailableView,
    Text: SwiftText,
    ContextMenu,
    Group: passThrough,
    Host: passThrough,
    RNHostView: ({ children }: { children?: unknown }) => children,
  };
});
