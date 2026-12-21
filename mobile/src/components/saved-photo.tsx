import { colors } from '@/theme/colors';
import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

type Props = { uri: string | null; accessibilityLabel: string };

/** A square, rounded photo on its own: nothing is laid over it, as in Photos. */
export function SavedPhoto({ uri, accessibilityLabel }: Props) {
  return (
    <View style={styles.frame}>
      {uri ? (
        <Image
          cachePolicy="none" // the photo is not kept on disk by the image library
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
        />
      ) : null}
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
  },
});
