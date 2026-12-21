import React, { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

/** Mock navigation and focus events for screen tests. */

const colorProxy = new Proxy({}, { get: (_target, name) => `color:${String(name)}` });
export const Color = { ios: colorProxy };

export const router = {
  push: jest.fn(),
  navigate: jest.fn(),
  back: jest.fn(),
  replace: jest.fn(),
  canGoBack: jest.fn(() => true),
};

let mockParams: Record<string, string> = {};
export function setLocalSearchParams(params: Record<string, string>) {
  mockParams = params;
}
export const useLocalSearchParams = () => mockParams;

/** Run the focus effect on mount and after each simulated return to the screen. */
export function useFocusEffect(callback: () => void | (() => void)) {
  useEffect(() => {
    let cleanup = callback();
    const refocus = () => {
      if (typeof cleanup === 'function') cleanup();
      cleanup = callback();
    };
    focusListeners.add(refocus);
    return () => {
      focusListeners.delete(refocus);
      if (typeof cleanup === 'function') cleanup();
    };
  }, [callback]);
}

const focusListeners = new Set<() => void>();
/** Simulate leaving and returning to each mounted screen. */
export function refocusScreens() {
  focusListeners.forEach((refocus) => refocus());
}

const passThrough = ({ children }: { children?: ReactNode }) => <>{children}</>;

export function Stack({ children }: { children?: ReactNode }) {
  return <View>{children}</View>;
}
/** A page's Stack.Screen shows its title, so tests can read what the header would say. */
Stack.Screen = ({ options }: { options?: { title?: string } }) =>
  options?.title ? <Text accessibilityRole="header">{options.title}</Text> : null;
/** Header buttons become plain buttons with their native accessibility labels. */
Stack.Toolbar = passThrough as ((props: {
  children?: ReactNode;
  placement?: string;
}) => ReactNode) & {
  Button: (props: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    disabled?: boolean;
  }) => ReactNode;
};
Stack.Toolbar.Button = ({ children, onPress, accessibilityLabel, disabled }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel}
    onPress={onPress}
    disabled={disabled}
  >
    <Text>{children}</Text>
  </Pressable>
);

// Screens count as focused unless a test says otherwise, as when switching tabs and back.
let screenFocused = true;
const focusWatchers = new Set<() => void>();
export function setScreenFocused(next: boolean) {
  screenFocused = next;
  focusWatchers.forEach((watcher) => watcher());
}
export const useIsFocused = () =>
  useSyncExternalStore(
    (watcher) => {
      focusWatchers.add(watcher);
      return () => focusWatchers.delete(watcher);
    },
    () => screenFocused,
  );

export const ThemeProvider = passThrough;
export const DarkTheme = {};
export const DefaultTheme = {};
