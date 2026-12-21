import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** Reanimated's initial value is a snapshot from app launch. Follow Settings changes too. */
export function useReduceMotion(): boolean {
  const [on, setOn] = useState(useReducedMotion());
  useEffect(() => {
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      pending = false;
      setOn(value);
    });
    // Catch changes made while this screen was closed. A newer event always wins.
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (pending) setOn(value);
      })
      .catch(() => undefined);
    return () => {
      pending = false;
      subscription.remove();
    };
  }, []);
  return on;
}
