import { colors } from '@/theme/colors';
import { text } from '@/theme/ui';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

type Props = { uri: string | null; accessibilityLabel: string };

/** A square, rounded photo on its own: nothing is laid over it, as in Photos. */
export function SavedPhoto({ uri, accessibilityLabel }: Props) {
  const [missingUri, setMissingUri] = useState<string | null>(null);
  return (
    <View style={styles.frame}>
      {uri && missingUri !== uri ? (
        <Image
          cachePolicy="none" // the photo is not kept on disk by the image library
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          onError={() => setMissingUri(uri)}
        />
      ) : (
        <>
          <SymbolView name="photo" size={32} tintColor={colors.secondaryLabel} accessible={false} />
          <Text style={[text.body, { textAlign: 'center' }]}>Preview unavailable</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: 28,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: colors.fill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
