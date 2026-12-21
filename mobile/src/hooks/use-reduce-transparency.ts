import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Whether Settings > Accessibility > Reduce Transparency is on, following changes live. */
export function useReduceTransparency(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.resolve(AccessibilityInfo.isReduceTransparencyEnabled())
      .then((value) => alive && setOn(value === true))
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setOn);
    return () => {
      alive = false;
      subscription?.remove();
    };
  }, []);
  return on;
}
