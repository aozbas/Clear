import { displayLabel, formatListDate, formatScore, formatWhen } from '@/lib/labels';
import type { HistoryEntry } from '@/lib/history';
import { colors } from '@/theme/colors';
import { text } from '@/theme/ui';
import { Button, ContextMenu, Group, Host, RNHostView } from '@expo/ui/swift-ui';
import { contentShape, shapes } from '@expo/ui/swift-ui/modifiers';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';

/** The card's corner radius. The long-press lift uses the same shape, so no outline shows around it. */
const CARD_RADIUS = 20;
/**
 * A hold this long is a long press, never a tap, so letting go after the menu opens does not also
 * open the result. It is shorter than the time SwiftUI takes to open the menu.
 */
const HOLD_MS = 350;
const LIFT_SHAPE = contentShape(
  shapes.roundedRectangle({ cornerRadius: CARD_RADIUS, roundedCornerStyle: 'continuous' }),
  'contextMenuPreview',
);

type Props = {
  entry: HistoryEntry;
  onDelete: () => void;
  /** Select mode: a tap ticks the row instead of opening it. */
  selecting?: boolean;
  selected?: boolean;
  onToggle?: () => void;
};

function Summary({
  entry,
  unavailable,
  onError,
}: {
  entry: HistoryEntry;
  unavailable: boolean;
  onError: () => void;
}) {
  return (
    <>
      {unavailable ? (
        <View style={[styles.thumb, styles.placeholder]}>
          <SymbolView name="photo" size={24} tintColor={colors.secondaryLabel} accessible={false} />
        </View>
      ) : (
        <Image
          source={{ uri: entry.imageUri }}
          cachePolicy="memory" // no second copy on disk that outlives a deleted result
          style={styles.thumb}
          contentFit="cover"
          accessible={false}
          onError={onError}
        />
      )}
      <View style={styles.info}>
        <View style={styles.titleRow}>
          <Text style={styles.name}>{displayLabel(entry.label)}</Text>
          <Text style={[text.caption, styles.date]}>{formatListDate(entry.createdAt)}</Text>
        </View>
        <Text style={text.caption}>
          {entry.mode === 'model'
            ? `${formatScore(entry.score)} model score`
            : 'Older result · Source unverified'}
        </Text>
      </View>
    </>
  );
}

/**
 * One saved result. Tap to open it, press and hold for the Delete menu. The menu is SwiftUI's own
 * context menu, told the card's exact shape, so the card lifts like a card in Apple's apps. In
 * select mode a circle slides in on the left and a tap ticks the row, like selecting photos in the
 * Photos app.
 */
export function HistoryRow({
  entry,
  onDelete,
  selecting = false,
  selected = false,
  onToggle,
}: Props) {
  // Once a press is held long enough to be a long press, the card stops looking pressed, so it
  // lifts into the menu at full strength.
  const [held, setHeld] = useState(false);
  const [missingUri, setMissingUri] = useState<string | null>(null);
  const unavailable = missingUri === entry.imageUri;
  // When the press began. A press held as long as a long press never opens the result, even if the
  // finger drifted enough for React Native to drop its own long-press timer.
  const pressedAt = useRef<number | null>(null);
  useEffect(() => setHeld(false), [selecting]);
  const score =
    entry.mode === 'model'
      ? `${formatScore(entry.score, true)} model score`
      : 'Older result, source unverified';
  const description = `${displayLabel(entry.label)}, ${score}, ${formatWhen(entry.createdAt)}${unavailable ? '. Preview unavailable.' : ''}`;
  const summary = (
    <Summary
      entry={entry}
      unavailable={unavailable}
      onError={() => setMissingUri(entry.imageUri)}
    />
  );

  if (selecting) {
    return (
      <Animated.View layout={LinearTransition.springify().damping(20)} exiting={FadeOut}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={description}
          accessibilityState={{ checked: selected }}
          onPress={onToggle}
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)}>
            <SymbolView
              name={selected ? 'checkmark.circle.fill' : 'circle'}
              size={24}
              tintColor={selected ? colors.tint : colors.tertiaryLabel}
              accessible={false}
            />
          </Animated.View>
          {summary}
        </Pressable>
      </Animated.View>
    );
  }

  return (
    <Animated.View layout={LinearTransition.springify().damping(20)} exiting={FadeOut}>
      {/* Laid out like Expo's own MenuView: the host sizes like a plain view, and the card is
          measured within the width the host has, so larger text wraps instead of being cut off. */}
      <Host ignoreSafeArea="all">
        <ContextMenu>
          <ContextMenu.Items>
            <Button label="Delete" systemImage="trash" role="destructive" onPress={onDelete} />
          </ContextMenu.Items>
          <ContextMenu.Trigger>
            <Group modifiers={[LIFT_SHAPE]}>
              <RNHostView matchContents={{ vertical: true }} boundedByHost>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={description}
                  accessibilityActions={[{ name: 'delete', label: 'Delete result' }]}
                  onAccessibilityAction={({ nativeEvent }) => {
                    if (nativeEvent.actionName === 'delete') onDelete();
                  }}
                  onTouchStart={({ nativeEvent }) => {
                    if (nativeEvent.touches.length === 1) pressedAt.current = Date.now();
                  }}
                  onTouchCancel={() => {
                    pressedAt.current = null;
                  }}
                  onPress={() => {
                    const began = pressedAt.current;
                    pressedAt.current = null;
                    if (began !== null && Date.now() - began >= HOLD_MS) return;
                    router.navigate(`/item/${entry.id}`);
                  }}
                  onLongPress={() => setHeld(true)}
                  onPressOut={() => setHeld(false)}
                  delayLongPress={HOLD_MS}
                  style={({ pressed }) => [styles.row, { opacity: pressed && !held ? 0.7 : 1 }]}
                >
                  {summary}
                </Pressable>
              </RNHostView>
            </Group>
          </ContextMenu.Trigger>
        </ContextMenu>
      </Host>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    borderRadius: CARD_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  thumb: { width: 64, height: 64, borderRadius: 14, backgroundColor: colors.fill },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  info: { flex: 1, gap: 2 },
  name: { fontSize: 17, fontWeight: '600', color: colors.label, flexShrink: 1 },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: 12,
    flexWrap: 'wrap', // only at large text sizes does the date drop below the name
  },
  date: { flexShrink: 0 },
});
