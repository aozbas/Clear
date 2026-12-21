import { colors } from '@/theme/colors';
import { Stack } from 'expo-router';
import { ScrollView, Text } from 'react-native';

/** A page of plain paragraphs under a small title, like a privacy or license page in Settings. */
export function PlainTextPage({ title, paragraphs }: { title: string; paragraphs: string[] }) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Stack.Screen options={{ title }} />
      {paragraphs.map((paragraph) => (
        <Text
          key={paragraph}
          selectable
          style={{ fontSize: 17, lineHeight: 22, color: colors.label }}
        >
          {paragraph}
        </Text>
      ))}
    </ScrollView>
  );
}
