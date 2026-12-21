import { ActionButton } from '@/components/action-button';
import { ScoreBars } from '@/components/score-reveal';
import { SavedPhoto } from '@/components/saved-photo';
import { history } from '@/lib/history-storage';
import type { HistoryEntry } from '@/lib/history';
import { displayLabel, formatScore, formatWhen, RESULT_LIMITS } from '@/lib/labels';
import { sortedClassScoreRows } from '@/lib/prediction';
import { colors } from '@/theme/colors';
import { layout, text } from '@/theme/ui';
import { router, Stack, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, ScrollView, Text, View } from 'react-native';

type Loaded =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'ready'; entry: HistoryEntry };

export default function ResultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const focused = useIsFocused();
  const focusedNow = useRef(focused);
  focusedNow.current = focused;
  // A page that is gone is not on screen either: a Delete finishing later must not move anyone.
  // A layout effect, so this holds from the moment the page is removed.
  useLayoutEffect(
    () => () => {
      focusedNow.current = false;
    },
    [],
  );

  // Read again each time the page is shown: About > Delete All may have removed it meanwhile.
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const generation = history.generation;
      setLoaded({ status: 'loading' });
      history
        .get(String(id))
        .then((entry) => {
          if (!alive) return;
          if (generation !== history.generation) {
            setAttempt((value) => value + 1);
            return;
          }
          setLoaded(entry ? { status: 'ready', entry } : { status: 'missing' });
        })
        .catch(() => alive && setLoaded({ status: 'error' }));
      return () => {
        alive = false;
      };
    }, [id, attempt]),
  );

  // Spoken once per change (not again on every return to the page).
  const spoken = useRef('');
  useEffect(() => {
    if (loaded.status === 'loading') return;
    const key = loaded.status === 'ready' ? `ready:${loaded.entry.id}` : loaded.status;
    if (key === spoken.current) return;
    spoken.current = key;
    if (loaded.status === 'ready') {
      const { entry } = loaded;
      AccessibilityInfo.announceForAccessibility(
        entry.mode === 'model'
          ? `Saved result: ${displayLabel(entry.label)}, ${formatScore(entry.score)} model score.`
          : `Older result, source unverified. ${displayLabel(entry.label)}. This could be a simulated example.`,
      );
    } else if (loaded.status === 'missing') {
      AccessibilityInfo.announceForAccessibility('This result is gone.');
    } else {
      AccessibilityInfo.announceForAccessibility('Could not read this result.');
    }
  }, [loaded]);

  if (loaded.status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Stack.Screen options={{ title: 'Result' }} />
        <ActivityIndicator
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Loading saved result"
        />
      </View>
    );
  }

  if (loaded.status === 'error') {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={layout.content}>
        <Stack.Screen options={{ title: 'Result' }} />
        <Text accessibilityRole="header" style={text.title}>
          Could not read this result
        </Text>
        <ActionButton label="Try Again" onPress={() => setAttempt((value) => value + 1)} />
      </ScrollView>
    );
  }

  if (loaded.status === 'missing') {
    return (
      <ScrollView
        contentContainerStyle={[
          layout.content,
          { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
        ]}
      >
        <Stack.Screen options={{ title: 'Result' }} />
        <Text accessibilityRole="header" style={text.title}>
          This result is gone
        </Text>
        <Text style={[text.body, { textAlign: 'center' }]}>
          It may have been deleted. Go back to History.
        </Text>
      </ScrollView>
    );
  }

  const { entry } = loaded;

  function confirmDelete() {
    Alert.alert('Delete this result?', 'The preview and result are removed from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          history
            .remove(entry.id)
            .then(() => {
              // Only if this page is still the one on screen: the person may have moved on.
              if (!focusedNow.current) return;
              if (router.canGoBack()) router.back();
              else router.replace('/(tabs)/(history)');
            })
            .catch(() => {
              if (focusedNow.current) Alert.alert('Could not delete', 'Try again.');
            });
        },
      },
    ]);
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={layout.content}>
      <Stack.Screen options={{ title: displayLabel(entry.label) }} />
      {/* Delete in the title bar. (The native bottom toolbar stays on screen, empty, once left.) */}
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="trash"
          accessibilityLabel="Delete this result"
          tintColor={colors.destructive}
          onPress={confirmDelete}
        />
      </Stack.Toolbar>
      <SavedPhoto uri={entry.imageUri} accessibilityLabel="The saved preview" />
      <View style={[layout.card, { gap: 4 }]}>
        <Text style={text.eyebrow}>
          {entry.mode === 'model' ? 'Experimental result' : 'Older result · Source unverified'}
        </Text>
        {!entry.mode ? (
          <Text style={text.body}>
            This may be a simulated example. Earlier versions did not distinguish sample answers
            from model results.
          </Text>
        ) : null}
        <Text accessibilityRole="header" style={[text.title, { fontSize: 28 }]} selectable>
          {displayLabel(entry.label)}
        </Text>
        <Text style={text.body}>
          {formatScore(entry.score)} {entry.mode === 'model' ? 'model score' : 'saved score'}
        </Text>
      </View>
      <View style={layout.card}>
        <Text accessibilityRole="header" style={text.title}>
          What this means
        </Text>
        <Text style={text.body}>{RESULT_LIMITS}</Text>
        <Text style={text.caption} selectable>
          {formatWhen(entry.createdAt)}
        </Text>
      </View>
      {entry.classScores ? (
        <View style={layout.card}>
          <Text accessibilityRole="header" style={text.title}>
            All categories
          </Text>
          <ScoreBars rows={sortedClassScoreRows(entry.classScores)} animated={false} />
        </View>
      ) : null}
    </ScrollView>
  );
}
