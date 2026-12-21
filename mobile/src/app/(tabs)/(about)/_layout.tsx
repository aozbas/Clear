import { largeTitleStack } from '@/theme/ui';
import { Stack } from 'expo-router';

// A page opened directly (for example from a link) still has this list to go back to.
export const unstable_settings = { anchor: 'index' };

export default function AboutStack() {
  return (
    <Stack screenOptions={largeTitleStack}>
      <Stack.Screen name="index" options={{ title: 'About' }} />
      <Stack.Screen
        name="privacy"
        options={{ title: 'What Happens to a Photo', headerLargeTitleEnabled: false }}
      />
      <Stack.Screen
        name="model"
        options={{ title: 'About the Model', headerLargeTitleEnabled: false }}
      />
      <Stack.Screen
        name="acknowledgements/index"
        options={{ title: 'Acknowledgements', headerLargeTitleEnabled: false }}
      />
      <Stack.Screen name="acknowledgements/[id]" options={{ headerLargeTitleEnabled: false }} />
    </Stack>
  );
}
