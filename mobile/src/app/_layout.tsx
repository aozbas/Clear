import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { history } from '@/lib/history-storage';
import { sweepCachedPhotos } from '@/lib/image';

export default function RootLayout() {
  const scheme = useColorScheme();
  useEffect(() => {
    // Photos left behind by a scan the app was closed in the middle of, and saved previews whose
    // result was deleted while the file could not be.
    sweepCachedPhotos();
    history.tidy().catch(() => undefined);
  }, []);
  return (
    // Gestures (pinch to zoom and tap to focus on the Scan camera) need this at the root.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="welcome"
            options={{
              presentation: 'formSheet',
              // First launch only: the notice must be accepted, so it cannot be swiped away.
              gestureEnabled: false,
              sheetGrabberVisible: false,
              // Full height, like Apple's own welcome pages.
              sheetAllowedDetents: [1],
              contentStyle: { backgroundColor: 'transparent' },
            }}
          />
        </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}
