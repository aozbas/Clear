import AsyncStorage from '@react-native-async-storage/async-storage';

// v3 explicitly discloses automatic saving before the first upload.
const KEY = 'clear.welcome.v3';
// Once the person taps Accept, a failed read on refocus must not reopen the sheet.
export const welcomeSession = { accepted: false };

/** Whether the person has seen and accepted the "not a medical device" notice on this phone. */
export async function hasAcceptedWelcome(): Promise<boolean> {
  if (welcomeSession.accepted) return true;
  try {
    return (await AsyncStorage.getItem(KEY)) === 'accepted';
  } catch {
    // If the phone cannot say, show the notice again. That is the safe direction.
    return false;
  }
}

export async function acceptWelcome(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, 'accepted');
  } catch {
    // The person accepted. Continue this session and ask again next launch.
  }
  welcomeSession.accepted = true;
}
