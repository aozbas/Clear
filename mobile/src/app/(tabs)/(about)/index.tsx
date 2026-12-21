import { Chevron } from '@/components/chevron';
import { history } from '@/lib/history-storage';
import { Column, FieldGroup, Host, ListItem, Row, Spacer, Text } from '@expo/ui';
import { accessibilityAddTraits, accessibilityElement, font } from '@expo/ui/swift-ui/modifiers';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AccessibilityInfo, Alert } from 'react-native';

export default function AboutScreen() {
  const [count, setCount] = useState('Loading…');
  const [deleting, setDeleting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      const generation = history.generation;
      history
        .list()
        .then((entries) => String(entries.length))
        .catch(() => 'Unknown')
        .then((value) => {
          if (active && generation === history.generation) setCount(value);
        });
      return () => {
        active = false;
        setCount('Loading…');
      };
    }, [refresh]),
  );

  function confirmDeleteAll() {
    Alert.alert(
      'Delete all saved results?',
      'This removes every saved result and preview from this phone. Your photo library is not touched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete All',
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            setCount('Loading…');
            try {
              await history.clear();
              AccessibilityInfo.announceForAccessibility('All saved results deleted.');
            } catch {
              Alert.alert(
                'Could not delete',
                'Some results or previews may remain on this phone. Tap Delete All Saved Results to try again.',
              );
            } finally {
              setDeleting(false);
              setRefresh((value) => value + 1);
            }
          },
        },
      ],
    );
  }

  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        <FieldGroup.Section>
          <Column alignment="center" spacing={6} style={{ paddingVertical: 12 }}>
            <Text modifiers={[font({ textStyle: 'title', weight: 'bold' })]}>Clear</Text>
            <Text
              modifiers={[font({ textStyle: 'headline' }), accessibilityAddTraits(['isHeader'])]}
            >
              Not a Medical Device
            </Text>
            <Text
              textStyle={{ color: 'secondary', textAlign: 'center' }}
              modifiers={[font({ textStyle: 'subheadline' })]}
            >
              Clear is an educational project about image classification. It cannot diagnose
              disease, and its results should never reassure or alarm anyone. For any skin concern,
              talk to a medical professional.
            </Text>
          </Column>
        </FieldGroup.Section>

        <FieldGroup.Section>
          <ListItem onPress={() => router.push('/privacy')} trailing={<Chevron />}>
            What Happens to a Photo
          </ListItem>
          <ListItem onPress={() => router.push('/model')} trailing={<Chevron />}>
            About the Model
          </ListItem>
        </FieldGroup.Section>

        <FieldGroup.Section title="On This Phone">
          <Row modifiers={[accessibilityElement('combine')]}>
            <Text>Saved Results</Text>
            <Spacer flexible />
            <Text textStyle={{ color: 'secondary' }}>{deleting ? 'Deleting…' : count}</Text>
          </Row>
        </FieldGroup.Section>

        <FieldGroup.Section>
          {/* A previous deletion may have left previews even when the index is empty. */}
          {deleting ? (
            <Row>
              <Text textStyle={{ color: 'secondary' }}>Delete All Saved Results</Text>
            </Row>
          ) : (
            <ListItem onPress={confirmDeleteAll}>
              <Text textStyle={{ color: 'red' }}>Delete All Saved Results</Text>
            </ListItem>
          )}
        </FieldGroup.Section>

        <FieldGroup.Section>
          <ListItem onPress={() => router.push('/acknowledgements')} trailing={<Chevron />}>
            Acknowledgements
          </ListItem>
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  );
}
