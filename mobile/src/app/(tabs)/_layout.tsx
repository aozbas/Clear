import { useFirstRunNotice } from '@/hooks/use-first-run-notice';
import { NativeTabs } from 'expo-router/native-tabs';

// Three native tabs. On iOS 26 the system draws them as a Liquid Glass tab bar.
export default function TabsLayout() {
  // Above every tab, so no link into the app can skip the first-launch notice.
  const accepted = useFirstRunNotice();
  if (!accepted) return null;
  return (
    <NativeTabs>
      <NativeTabs.Trigger name="(scan)" accessibilityLabel="Scan">
        <NativeTabs.Trigger.Icon sf="camera.fill" />
        <NativeTabs.Trigger.Label>Scan</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(history)" accessibilityLabel="History">
        <NativeTabs.Trigger.Icon sf="clock.fill" />
        <NativeTabs.Trigger.Label>History</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(about)" accessibilityLabel="About">
        <NativeTabs.Trigger.Icon sf="info.circle.fill" />
        <NativeTabs.Trigger.Label>About</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
