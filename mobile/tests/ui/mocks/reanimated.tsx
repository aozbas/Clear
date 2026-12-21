import { View } from 'react-native';

/**
 * A stand-in for the parts of Reanimated the app uses. Animations jump straight to their end, and
 * Reduce Motion reads as on, so screens show their final values at once.
 */

const finalValue = (...args: unknown[]) => args[args.length - 1];
export const ReduceMotion = { Never: 'never' };
export const withTiming = (value: unknown) => value;
export const withSpring = (value: unknown) => value;
export const withDelay = (_ms: number, value: unknown) => value;
export const withSequence = finalValue;

export const useSharedValue = <T,>(value: T) => ({ value });
export const useAnimatedStyle = (style: () => object) => style();
let reduceMotion = true;
/** Tests can switch Reduce Motion off to see the score count up. */
export function setReducedMotion(on: boolean) {
  reduceMotion = on;
}
export const useReducedMotion = () => reduceMotion;

/** Entering, exiting and layout animations: chainable, and they do nothing. */
function chainable(): unknown {
  const target: Record<string, unknown> = {};
  return new Proxy(target, { get: () => () => chainable() });
}
export const FadeIn = chainable();
export const FadeOut = chainable();
export const FadeInDown = chainable();
export const FadeOutDown = chainable();
export const LinearTransition = chainable();

export const createAnimatedComponent = <T,>(component: T) => component;

const Animated = { View, createAnimatedComponent };
export default Animated;
