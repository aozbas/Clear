import { GlassButton } from '@/components/glass-button';
import { HistoryRow } from '@/components/history-row';
import { confirmResultDeletion, showDeleteFailed } from '@/lib/history-alerts';
import { history } from '@/lib/history-storage';
import type { HistoryEntry } from '@/lib/history';
import { layout, TAB_BAR_HEIGHT, text } from '@/theme/ui';
import { Host } from '@expo/ui';
import { Button, ContentUnavailableView } from '@expo/ui/swift-ui';
import * as Haptics from 'expo-haptics';
import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type Loaded =
  { status: 'loading' } | { status: 'error' } | { status: 'ready'; entries: HistoryEntry[] };

const DELETE_BUTTON_MIN_HEIGHT = 52;

// ContentUnavailableView needs iOS 17. Expo Go also runs on older iPhones, which get plain text.
function hasContentUnavailableView(): boolean {
  return Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 17;
}

/** An empty or failed History, as iOS shows one, with an optional button. */
function Unavailable({
  title,
  systemImage,
  description,
  action,
}: {
  title: string;
  systemImage: 'clock' | 'exclamationmark.triangle';
  description: string;
  action?: { label: string; onPress: () => void };
}) {
  if (hasContentUnavailableView()) {
    return (
      <Host style={{ flex: 1 }}>
        <ContentUnavailableView
          title={title}
          systemImage={systemImage}
          description={description}
          actions={action ? <Button label={action.label} onPress={action.onPress} /> : undefined}
        />
      </Host>
    );
  }
  return (
    // Scrolls, so the button stays reachable at the largest text sizes.
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.unavailable}
    >
      <Text accessibilityRole="header" style={[text.title, styles.centered]}>
        {title}
      </Text>
      <Text style={[text.body, styles.centered]}>{description}</Text>
      {action ? <GlassButton label={action.label} onPress={action.onPress} /> : null}
    </ScrollView>
  );
}

export default function HistoryScreen() {
  // Delete All invalidates the rows, selection and toolbar together, even on a hidden tab.
  const generation = useSyncExternalStore(history.subscribeToClear, () => history.generation);
  return <HistoryList key={generation} />;
}

function HistoryList() {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [deleteButtonHeight, setDeleteButtonHeight] = useState(DELETE_BUTTON_MIN_HEIGHT);
  const insets = useSafeAreaInsets();
  const focused = useRef(false);
  const latestRead = useRef(0);

  const load = useCallback(async () => {
    if (!focused.current) return;
    const read = ++latestRead.current;
    try {
      const entries = await history.list();
      if (read !== latestRead.current) return;
      setLoaded({ status: 'ready', entries });
      // Remove deleted results from the selection. An empty list ends Select.
      const ids = new Set(entries.map((entry) => entry.id));
      setSelected((previous) => new Set([...previous].filter((id) => ids.has(id))));
      if (entries.length === 0) setSelecting(false);
    } catch {
      if (read === latestRead.current) setLoaded({ status: 'error' });
    }
  }, []);

  // Reload whenever the tab is shown, so a result saved on the Scan tab is already here, and again
  // at midnight while it is shown, so short dates like "Yesterday" move on with the day.
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      let timer: ReturnType<typeof setTimeout>;
      const atNextMidnight = () => {
        const now = new Date();
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        timer = setTimeout(
          () => {
            void load();
            atNextMidnight();
          },
          midnight.getTime() - now.getTime() + 1000,
        );
      };
      atNextMidnight();
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void load();
      });
      return () => {
        focused.current = false;
        latestRead.current += 1;
        clearTimeout(timer);
        subscription.remove();
      };
    }, [load]),
  );

  async function remove(id: string) {
    await history
      .remove(id)
      .then(() => AccessibilityInfo.announceForAccessibility('Saved result deleted.'))
      .catch(() => showDeleteFailed(() => remove(id)));
    await load();
  }

  const entries = loaded.status === 'ready' ? loaded.entries : [];
  const count = selected.size;
  const allSelected = entries.length > 0 && count === entries.length;
  const selectionButtonLabel = selecting ? 'Done' : 'Select';
  const selectAllButtonLabel = allSelected ? 'Deselect All' : 'Select All';

  useEffect(() => {
    if (selecting) {
      AccessibilityInfo.announceForAccessibility(
        `${count} ${count === 1 ? 'result' : 'results'} selected.`,
      );
    }
  }, [count, selecting]);

  useEffect(() => {
    if (loaded.status === 'error') {
      AccessibilityInfo.announceForAccessibility('Could not load History.');
    }
  }, [loaded]);

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  function toggle(id: string) {
    Haptics.selectionAsync().catch(() => undefined);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(entries.map((entry) => entry.id)));
  }

  function confirmDelete() {
    const noun = count === 1 ? 'result' : 'results';
    const ids = [...selected];
    async function removeSelected() {
      try {
        await history.removeMany(ids);
        AccessibilityInfo.announceForAccessibility(`${count} ${noun} deleted.`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      } catch {
        showDeleteFailed(removeSelected);
      }
      stopSelecting();
      await load();
    }
    Alert.alert(
      `Delete ${count} ${noun}?`,
      `The ${noun} and ${count === 1 ? 'its preview' : 'their previews'} are removed from this phone. This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: removeSelected,
        },
      ],
    );
  }

  if (loaded.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Stack.Screen options={{ title: 'History' }} />
        <ActivityIndicator
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Loading History"
        />
      </View>
    );
  }

  if (loaded.status === 'error') {
    return (
      <>
        <Stack.Screen options={{ title: 'History' }} />
        <Unavailable
          title="Could Not Load History"
          systemImage="exclamationmark.triangle"
          description="Something went wrong reading the saved results on this phone."
          action={{ label: 'Try Again', onPress: () => void load() }}
        />
      </>
    );
  }

  const title = !selecting ? 'History' : count === 0 ? 'Select Results' : `${count} Selected`;

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title }} />
      {entries.length > 0 ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Button
            accessibilityLabel={selectionButtonLabel}
            variant={selecting ? 'done' : 'plain'}
            onPress={selecting ? stopSelecting : () => setSelecting(true)}
          >
            {selectionButtonLabel}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}
      {selecting ? (
        <Stack.Toolbar placement="left">
          <Stack.Toolbar.Button accessibilityLabel={selectAllButtonLabel} onPress={toggleAll}>
            {selectAllButtonLabel}
          </Stack.Toolbar.Button>
        </Stack.Toolbar>
      ) : null}

      {entries.length === 0 ? (
        <Unavailable
          title="No Saved Results"
          systemImage="clock"
          description="Model results are kept here, on this phone. Simulated results are never saved."
        />
      ) : (
        <FlatList
          data={entries}
          keyExtractor={(entry) => entry.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            layout.content,
            selecting && { paddingBottom: 44 + deleteButtonHeight },
          ]}
          renderItem={({ item }) => (
            <HistoryRow
              entry={item}
              onDelete={() => confirmResultDeletion(() => remove(item.id))}
              selecting={selecting}
              selected={selected.has(item.id)}
              onToggle={() => toggle(item.id)}
            />
          )}
        />
      )}

      {selecting ? (
        // A floating Delete above the tab bar. (The native bottom toolbar is not used: it stays on
        // screen, empty, after its buttons are gone.)
        <Animated.View
          entering={FadeInDown.springify().damping(20)}
          exiting={FadeOutDown.duration(150)}
          onLayout={({ nativeEvent }) => setDeleteButtonHeight(nativeEvent.layout.height)}
          style={[styles.floating, { bottom: insets.bottom + TAB_BAR_HEIGHT }]}
        >
          <GlassButton
            label={count === 0 ? 'Delete' : `Delete (${count})`}
            destructive
            disabled={count === 0}
            onPress={confirmDelete}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  floating: { position: 'absolute', left: 16, right: 16 },
  unavailable: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    padding: 32,
  },
  centered: { textAlign: 'center' },
});
