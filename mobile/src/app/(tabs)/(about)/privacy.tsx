import { PlainTextPage } from '@/components/plain-text-page';
import { apiHost, API_BASE_URL } from '@/lib/config';

export default function PrivacyScreen() {
  return (
    <PlainTextPage
      title="What Happens to a Photo"
      paragraphs={[
        `When you scan, CLEAR resizes and re-saves a copy on this phone to remove hidden details such as location. The copy goes to ${apiHost()}. The CLEAR server does not save the photo or the answer.${API_BASE_URL.startsWith('http:') ? ' This connection is unencrypted. Use only sample photos on a trusted network.' : ''}`,
        'The CLEAR launchers turn off optional Expo CLI telemetry. When you’re signed in, Expo CLI still sends Expo the project name, your computer’s hostname, the development server’s local network address and any installation IDs for devices that recently opened the project. These session updates contain no photos or scan results.',
        'CLEAR automatically saves each model result and a small preview in History on this phone. Simulated results and photos without a result are excluded. Delete individual results in History or use Delete All Saved Results in About.',
        'The previews are kept where iCloud Backup does not copy them, so the iPhone may remove them to free up space. The results themselves (the category and score, no picture) can be part of an iCloud Backup.',
      ]}
    />
  );
}
