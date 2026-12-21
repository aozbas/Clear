import { Alert } from 'react-native';

export function confirmResultDeletion(remove: () => void) {
  Alert.alert('Delete this result?', 'The preview and result are removed from this phone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: remove },
  ]);
}

/** Keep the same IDs for a retry, even if the index was updated before a file failed. */
export function showDeleteFailed(retry: () => void) {
  Alert.alert(
    'Could not delete',
    'Some saved data may remain on this phone. You can also clear all results and previews in About.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Try Again', onPress: retry },
    ],
  );
}
