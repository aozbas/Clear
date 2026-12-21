import { ACKNOWLEDGEMENTS } from '@/lib/acknowledgements';
import { Chevron } from '@/components/chevron';
import { FieldGroup, Host, ListItem } from '@expo/ui';
import { router } from 'expo-router';

/** A native grouped list, one row per credit, like Settings > General > Legal. */
export default function AcknowledgementsScreen() {
  return (
    <Host style={{ flex: 1 }}>
      <FieldGroup>
        {ACKNOWLEDGEMENTS.map((group) => (
          <FieldGroup.Section key={group.title} title={group.title}>
            {group.items.map((item) => (
              <ListItem
                key={item.id}
                testID={`acknowledgement-${item.id}`}
                onPress={() => router.push(`/acknowledgements/${item.id}`)}
                trailing={<Chevron />}
              >
                {item.name}
              </ListItem>
            ))}
          </FieldGroup.Section>
        ))}
      </FieldGroup>
    </Host>
  );
}
