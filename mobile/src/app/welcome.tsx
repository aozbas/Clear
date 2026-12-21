import { ActionButton } from '@/components/action-button';
import { apiHost, API_BASE_URL } from '@/lib/config';
import { acceptWelcome } from '@/lib/welcome';
import { colors } from '@/theme/colors';
import { layout } from '@/theme/ui';
import { router } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const FEATURES: { symbol: SymbolViewProps['name']; title: string; text: string }[] = [
  {
    symbol: 'camera.fill',
    title: 'Scan a Sample',
    text: 'Take or choose a non-sensitive sample photo. Clear automatically sends a copy to your computer.',
  },
  {
    symbol: 'desktopcomputer',
    title: 'Where Your Photo Goes',
    text: `Clear removes location data before sending the copy to ${apiHost()}. The server does not save the photo or result.${API_BASE_URL.startsWith('http:') ? ' This connection is unencrypted. Use a trusted network.' : ''}`,
  },
  {
    symbol: 'clock.fill',
    title: 'History on This Phone',
    text: 'Clear automatically saves model results and small previews on this iPhone. Results may enter iCloud Backup. Delete them in History or clear all in About.',
  },
];

/** One row of the welcome page: a symbol on the left, a bold title and a line of text. */
function FeatureRow({ symbol, title, text }: (typeof FEATURES)[number]) {
  return (
    // VoiceOver reads the title and description together.
    <View style={styles.row} accessible accessibilityLabel={`${title}. ${text}`}>
      <View style={styles.symbolColumn}>
        <SymbolView
          name={symbol}
          size={26}
          tintColor={colors.tint}
          style={{ width: 26, height: 26 }}
          accessible={false}
        />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowBody}>{text}</Text>
      </View>
    </View>
  );
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * First launch, in the style of Apple's own welcome pages: what the app does, then the "not a
 * medical device" notice, which must be accepted. Everything is in place as the sheet comes up.
 */
export default function WelcomeSheet() {
  const [busy, setBusy] = useState(false);
  const accepting = useRef(false);
  const { bottom } = useSafeAreaInsets();

  async function accept() {
    // A second tap before the button turns grey must not close twice.
    if (accepting.current) return;
    accepting.current = true;
    setBusy(true);
    await acceptWelcome();
    close();
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical={false}
      contentContainerStyle={[styles.content, { paddingBottom: 24 + bottom }]}
    >
      <View style={styles.top}>
        {/* Grows with Larger Text the way iOS's own large titles do, not 3.5 times over. */}
        <Text accessibilityRole="header" dynamicTypeRamp="largeTitle" style={styles.title}>
          Welcome to Clear
        </Text>
        <View style={styles.rows}>
          {FEATURES.map((feature) => (
            <FeatureRow key={feature.title} {...feature} />
          ))}
        </View>
      </View>
      {/* The button sits under the notice, so the notice comes first even with very large text. */}
      <View style={styles.bottom}>
        <View style={layout.card}>
          <Text accessibilityRole="header" style={styles.rowTitle}>
            Not a medical device
          </Text>
          <Text style={styles.rowBody}>
            Clear is an educational project. It cannot diagnose or rule out skin cancer or any other
            condition. Talk to a healthcare professional about any skin concern, whatever the
            app&apos;s result.
          </Text>
        </View>
        <ActionButton
          label="Acknowledge"
          accessibilityHint="Closes this notice."
          onPress={accept}
          disabled={busy}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 48, gap: 32 },
  top: { flexGrow: 1, gap: 32 },
  title: {
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '700',
    textAlign: 'center',
    color: colors.label,
  },
  rows: { gap: 24 },
  row: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  symbolColumn: { width: 40, alignItems: 'center', paddingTop: 2 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: colors.label },
  rowBody: { fontSize: 16, lineHeight: 21, color: colors.secondaryLabel },
  bottom: { gap: 16 },
});
