import { hasAcceptedWelcome } from '@/lib/welcome';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

/** On the very first launch, shows the "not a medical device" sheet before anything else. */
export function useFirstRunNotice() {
  const [accepted, setAccepted] = useState(false);
  // The tabs regain focus when the first-launch sheet closes, including after a deep link.
  useFocusEffect(
    useCallback(() => {
      if (accepted) return;
      let alive = true;
      hasAcceptedWelcome().then((seen) => {
        if (!alive) return;
        if (seen) setAccepted(true);
        else router.push('/welcome');
      });
      return () => {
        alive = false;
      };
    }, [accepted]),
  );
  return accepted;
}
