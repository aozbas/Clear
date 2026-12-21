import { ScanProvider } from '@/hooks/scan-session';
import { Stack } from 'expo-router';
import { useWindowDimensions } from 'react-native';

// A link straight to the result sheet still opens with the camera screen underneath it.
export const unstable_settings = { anchor: 'index' };

export default function ScanStack() {
  const { fontScale } = useWindowDimensions();
  const bigText = fontScale > 1.3;
  return (
    <ScanProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" options={{ title: 'Scan' }} />
        <Stack.Screen
          name="result"
          options={{
            presentation: 'formSheet',
            // The grabber only means something when the sheet has two heights to move between.
            sheetGrabberVisible: !bigText,
            // With large accessibility text the half-height sheet would show almost nothing.
            sheetAllowedDetents: bigText ? [1] : [0.5, 1],
            contentStyle: { backgroundColor: 'transparent' },
            // A bar with only the Close button, floating over the sheet's content.
            headerShown: true,
            headerTransparent: true,
            headerShadowVisible: false,
            title: '',
          }}
        />
      </Stack>
    </ScanProvider>
  );
}
