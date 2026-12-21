import { displayLabel, formatScore } from '@/lib/labels';
import type { ClassScoreRow } from '@/lib/prediction';
import { colors } from '@/theme/colors';
import { text } from '@/theme/ui';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
} from 'react-native-reanimated';

const COUNT_MS = 600;
const BAR_STAGGER_MS = 60;
const BAR_SPRING = { damping: 20, stiffness: 140 };

function easeOutCubic(t: number) {
  return 1 - (1 - t) ** 3;
}

/** The score counts up from 0 once. With Reduce Motion on, it starts at its final value. */
function useCountUp(target: number, animated: boolean): number {
  const [value, setValue] = useState(animated ? 0 : target);
  const [start] = useState(Date.now);

  useEffect(() => {
    if (!animated) {
      setValue(target);
      return;
    }
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / COUNT_MS);
      setValue(target * easeOutCubic(t));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, animated, start]);

  return animated ? value : target;
}

/** The top result's score, counting up. Screen readers always hear the final value. */
export function ScoreHeadline({
  score,
  animated,
  simulated = false,
}: {
  score: number;
  animated: boolean;
  simulated?: boolean;
}) {
  const shown = useCountUp(score, animated);
  const description = simulated ? 'simulated score' : 'model score';
  return (
    <Text
      style={text.body}
      accessible
      accessibilityLabel={`${formatScore(score, true)} ${description}`}
      testID="score-headline"
    >
      <Text style={styles.number}>{formatScore(shown)}</Text> {description}
    </Text>
  );
}

function Bar({ score, index, animated }: { score: number; index: number; animated: boolean }) {
  const width = useSharedValue(animated ? 0 : score);

  useEffect(() => {
    width.value = animated
      ? withDelay(index * BAR_STAGGER_MS, withSpring(score, BAR_SPRING), ReduceMotion.Never)
      : score;
  }, [score, index, animated, width]);

  const style = useAnimatedStyle(() => ({
    width: `${Math.min(1, Math.max(0, width.value)) * 100}%`,
  }));
  return (
    <View
      style={styles.track}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[styles.bar, style]} />
    </View>
  );
}

/**
 * Every category's score, highest first. On a new result the bars grow in one after another;
 * a saved result (animated false) shows them at once, as a reference page should.
 */
export function ScoreBars({
  rows,
  animated,
  simulated = false,
}: {
  rows: ClassScoreRow[];
  animated: boolean;
  simulated?: boolean;
}) {
  return (
    <View style={styles.list}>
      {rows.map((row, index) => (
        <View
          key={row.label}
          style={styles.row}
          accessible
          accessibilityLabel={`${simulated ? 'Simulated score. ' : ''}${displayLabel(row.label)}, ${formatScore(row.score, true)}`}
        >
          <View style={styles.names}>
            <Text style={styles.name}>{displayLabel(row.label)}</Text>
            <Text style={styles.value}>{formatScore(row.score)}</Text>
          </View>
          <Bar score={row.score} index={index} animated={animated} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  number: { fontWeight: '700', color: colors.label, fontVariant: ['tabular-nums'] },
  list: { gap: 12 },
  row: { gap: 6 },
  names: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  name: { fontSize: 15, color: colors.label, flexShrink: 1 },
  value: { fontSize: 15, color: colors.secondaryLabel, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.fill, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.tint },
});
