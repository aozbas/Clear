import { PlainTextPage } from '@/components/plain-text-page';
import { findAcknowledgement } from '@/lib/acknowledgements';
import { useLocalSearchParams } from 'expo-router';

/** One credit as plain text, like a license page in Settings. */
export default function AcknowledgementScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = findAcknowledgement(id);
  if (!item) {
    return (
      <PlainTextPage
        title="Acknowledgement"
        paragraphs={['This acknowledgement could not be found.']}
      />
    );
  }
  const paragraphs = [item.credit, item.usedFor];
  if (item.license) paragraphs.push(`License: ${item.license}`);
  return <PlainTextPage title={item.name} paragraphs={paragraphs} />;
}
