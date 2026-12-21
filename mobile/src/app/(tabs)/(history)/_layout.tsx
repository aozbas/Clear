import { largeTitleStack } from '@/theme/ui';
import { Stack } from 'expo-router';

// A page opened directly (for example from a link) still has this list to go back to.
export const unstable_settings = { anchor: 'index' };

export default function HistoryStack() {
  return (
    <Stack screenOptions={largeTitleStack}>
      <Stack.Screen name="index" options={{ title: 'History' }} />
      <Stack.Screen
        name="item/[id]"
        options={{ title: 'Result', headerLargeTitleEnabled: false }}
      />
    </Stack>
  );
}
