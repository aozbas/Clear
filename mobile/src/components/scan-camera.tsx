import { ActionButton } from '@/components/action-button';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import type { Photo } from '@/hooks/use-scan';
import { deleteCachedFile } from '@/lib/image';
import { useReduceTransparency } from '@/hooks/use-reduce-transparency';
import { colors } from '@/theme/colors';
import { TAB_BAR_HEIGHT, text } from '@/theme/ui';
import { CameraView, useCameraPermissions, type FocusMode } from 'expo-camera';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';
import { useIsFocused } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ColorValue,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const RING = 76;
/** The row of floating camera controls: the shutter ring is the tallest part. */
const CONTROLS_HEIGHT = 78;
const HINT_GAP = 14;
const ZOOM_PER_PINCH = 0.4; // how much zoom one doubling of the pinch adds
const ZOOM_PER_ACTION = 0.1;
const REFOCUS_HOLD_MS = 2500;
const CAPTURE_ERROR = 'The photo could not be taken. Try again.';
const CAMERA_ACTIONS = [
  { name: 'increment', label: 'Zoom in' },
  { name: 'decrement', label: 'Zoom out' },
  { name: 'refocus', label: 'Refocus' },
];
// Drawn over the live camera picture, which has no light or dark mode, so these are always white.
const OVER_CAMERA = 'rgba(255,255,255,0.92)';
// Give white strokes a dark edge even when the subject fills the frame with white.
const CAMERA_OUTLINE = '0px 0px 0px 1.5px rgba(0,0,0,0.55)';
/** The opaque dark gray iOS uses for controls over a picture when Reduce Transparency is on. */
const SOLID_OVER_CAMERA = 'rgb(28,28,30)';

type Props = {
  onCapture: (photo: Photo) => void;
  onPickLibrary: () => void;
  disabled?: boolean;
};

function clamp(value: number) {
  return Math.min(1, Math.max(0, value));
}

/**
 * The camera supports pinch-to-zoom and tap-to-refocus. On iOS, expo-camera cannot set a
 * focus point. A tap restarts autofocus across the frame, so the ring stays centered.
 */
export function ScanCamera({ onCapture, onPickLibrary, disabled = false }: Props) {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReduceMotion();
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [failed, setFailed] = useState(false);
  // The camera itself would not start (rare: another app holds it, or a system fault).
  const [startFailed, setStartFailed] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const [zoom, setZoom] = useState(0);
  const zoomAtStart = useRef(0);
  const zoomNow = useRef(0);
  // "off" keeps refocusing on its own; "on" focuses once and holds. A tap switches to a fresh "on".
  const [autofocus, setAutofocus] = useState<FocusMode>('off');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const ringScale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [{ scale: ringScale.value }],
  }));

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // Coming back from Settings: ask iOS again, so turning the camera on there takes effect at once.
  useEffect(() => {
    if (!focused) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void getPermission().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [focused, getPermission]);

  useEffect(() => {
    if (failed && focused) AccessibilityInfo.announceForAccessibility(CAPTURE_ERROR);
  }, [failed, focused]);

  function later(ms: number, action: () => void) {
    timers.current.push(setTimeout(action, ms));
  }

  function refocus() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (reducedMotion) {
      ringScale.value = 1;
      ringOpacity.value = 1;
      later(800, () => {
        ringOpacity.value = 0;
      });
    } else {
      // The live setting above takes precedence over Reanimated's app-launch snapshot.
      ringScale.value = withSequence(
        ReduceMotion.Never,
        withTiming(1.3, { duration: 0 }),
        withTiming(1, { duration: 220 }),
      );
      ringOpacity.value = withSequence(
        ReduceMotion.Never,
        withTiming(1, { duration: 120 }),
        withDelay(800, withTiming(0, { duration: 300 })),
      );
    }
    Haptics.selectionAsync().catch(() => undefined);
    setAutofocus('off');
    later(50, () => setAutofocus('on'));
    later(REFOCUS_HOLD_MS, () => setAutofocus('off'));
  }

  function changeZoom(value: number) {
    const next = clamp(value);
    zoomNow.current = next;
    setZoom(next);
  }

  const granted = permission?.granted === true;
  const cameraOn = granted && !startFailed;
  const canShoot = focused && cameraOn && ready && !capturing && !disabled;
  const pinch = Gesture.Pinch()
    .enabled(canShoot)
    .runOnJS(true)
    .onStart(() => {
      zoomAtStart.current = zoomNow.current;
    })
    .onUpdate((event) => {
      changeZoom(zoomAtStart.current + Math.log2(event.scale) * ZOOM_PER_PINCH);
    });
  const tap = Gesture.Tap()
    .enabled(canShoot)
    .runOnJS(true)
    .onEnd((event, success) => {
      if (success) refocus();
    });

  // The notices scroll at large text sizes, and keep clear of the library button below them.
  const controlsBottom = insets.bottom + TAB_BAR_HEIGHT + 12;
  const noticeBottom = controlsBottom + CONTROLS_HEIGHT + 16;
  // Counts the times the person left this screen. A photo whose shutter was pressed before they
  // left is not scanned, even if they are back by the time it arrives.
  const departures = useRef(0);
  useLayoutEffect(() => {
    if (!focused) {
      departures.current += 1;
      setFailed(false);
    }
  }, [focused]);
  // A layout effect, so this holds from the moment the camera is removed.
  useLayoutEffect(
    () => () => {
      departures.current += 1;
    },
    [],
  );

  async function takePhoto() {
    if (!camera.current || !canShoot) return;
    setCapturing(true);
    setFailed(false);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    const pressedDuring = departures.current;
    try {
      const picture = await camera.current.takePictureAsync({ quality: 1 });
      if (!picture) throw new Error('No picture');
      if (departures.current !== pressedDuring) {
        deleteCachedFile(picture.uri);
        return;
      }
      onCapture({ uri: picture.uri, width: picture.width, height: picture.height });
    } catch {
      if (departures.current === pressedDuring) setFailed(true);
    } finally {
      setCapturing(false);
    }
  }

  let viewport: ReactNode;
  if (!permission) {
    viewport = null;
  } else if (!granted) {
    viewport = (
      <ScrollView
        style={StyleSheet.absoluteFill}
        contentContainerStyle={[styles.notice, { paddingBottom: noticeBottom }]}
      >
        <SymbolView
          name="camera.fill"
          size={36}
          tintColor={colors.secondaryLabel}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <Text style={[text.title, { textAlign: 'center' }]} accessibilityRole="header">
          Camera access
        </Text>
        <Text style={[text.body, { textAlign: 'center' }]}>
          {permission.canAskAgain
            ? 'Clear uses the camera only while you scan. iOS will ask for camera access.'
            : 'Camera access is off. Turn it on in Settings, or choose a photo instead.'}
        </Text>
        {permission.canAskAgain ? (
          <ActionButton
            label="Use Camera"
            accessibilityHint="Opens the iOS camera permission prompt."
            onPress={requestPermission}
          />
        ) : (
          <ActionButton label="Open Settings" onPress={() => Linking.openSettings()} />
        )}
      </ScrollView>
    );
  } else if (startFailed) {
    viewport = (
      <ScrollView
        style={StyleSheet.absoluteFill}
        contentContainerStyle={[styles.notice, { paddingBottom: noticeBottom }]}
      >
        <Text style={[text.title, { textAlign: 'center' }]} accessibilityRole="header">
          The camera could not start
        </Text>
        <Text style={[text.body, { textAlign: 'center' }]}>
          Try again, or choose a photo instead.
        </Text>
        <ActionButton
          label="Try Again"
          onPress={() => {
            setReady(false);
            setStartFailed(false);
            setCameraKey((key) => key + 1);
          }}
        />
      </ScrollView>
    );
  } else {
    viewport = (
      <GestureDetector gesture={Gesture.Race(pinch, tap)}>
        <View
          style={StyleSheet.absoluteFill}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Camera. Center one skin spot in the circle."
          accessibilityHint="Adjust the zoom or use the Refocus action."
          accessibilityState={{ disabled: !canShoot }}
          accessibilityValue={{ text: zoomDescription(zoom) }}
          accessibilityActions={CAMERA_ACTIONS}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (!canShoot) return;
            if (actionName === 'increment') changeZoom(zoomNow.current + ZOOM_PER_ACTION);
            if (actionName === 'decrement') changeZoom(zoomNow.current - ZOOM_PER_ACTION);
            if (actionName === 'refocus') refocus();
          }}
        >
          <CameraView
            key={cameraKey}
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing="back"
            active={focused && !disabled}
            zoom={zoom}
            autofocus={autofocus}
            animateShutter={!reducedMotion}
            onCameraReady={() => setReady(true)}
            onMountError={() => setStartFailed(true)}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <CameraGuide bottom={noticeBottom} failed={failed}>
            <Animated.View style={[styles.ring, ringStyle]} />
          </CameraGuide>
        </View>
      </GestureDetector>
    );
  }

  // With the live picture behind them the controls are white; without it they follow the theme.
  const tint = cameraOn ? OVER_CAMERA : colors.label;
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: cameraOn ? 'black' : colors.background }]}
    >
      {viewport}
      <View style={[styles.bottom, { bottom: controlsBottom }]}>
        {failed ? (
          <Pill>
            <Text style={[styles.pillText, { color: tint }]}>{CAPTURE_ERROR}</Text>
          </Pill>
        ) : null}
        <View style={styles.controls}>
          <RoundGlass
            label="Choose Photo"
            icon="photo.on.rectangle"
            tint={tint}
            onPress={onPickLibrary}
            disabled={!focused || disabled || capturing}
          />
          {cameraOn ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Take photo"
              accessibilityState={{ disabled: !canShoot, busy: capturing }}
              disabled={!canShoot}
              onPress={() => void takePhoto()}
              style={[styles.shutter, { borderColor: tint, opacity: canShoot ? 1 : 0.35 }]}
            >
              {({ pressed }) => (
                <View
                  accessible={false}
                  style={[
                    styles.shutterDisc,
                    { backgroundColor: tint },
                    pressed && (reducedMotion ? styles.pressed : styles.shrunk),
                  ]}
                />
              )}
            </Pressable>
          ) : (
            <View style={styles.shutterSpace} />
          )}
          <View style={styles.side} />
        </View>
      </View>
    </View>
  );
}

/** Keep the guide and focus ring on the center crop, regardless of caption size. */
function CameraGuide({
  bottom,
  failed,
  children,
}: {
  bottom: number;
  failed: boolean;
  children: ReactNode;
}) {
  const { top } = useSafeAreaInsets();
  const solid = useReduceTransparency();
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const [hintHeight, setHintHeight] = useState(0);
  const below = height / 2 - bottom;
  const above = height / 2 - top - 16;
  const preferred = width * 0.29;
  // Move the hint above the circle if larger text or an error would overlap the controls.
  const hintSpace = HINT_GAP + hintHeight;
  const hintAbove = failed || preferred + hintSpace > below;
  const radius = Math.max(0, Math.min(preferred, below, (hintAbove ? above : below) - hintSpace));
  const offset = height / 2 + radius + HINT_GAP;

  return (
    <View
      pointerEvents="none"
      style={[styles.guideLayer, { opacity: height && hintHeight ? 1 : 0 }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={({ nativeEvent: { layout } }) =>
        setSize({ width: layout.width, height: layout.height })
      }
    >
      <View testID="camera-guide" style={[styles.guide, { width: radius * 2 }]} />
      {children}
      <View
        style={[styles.hintContainer, hintAbove ? { bottom: offset } : { top: offset }]}
        onLayout={({ nativeEvent: { layout } }) => setHintHeight(layout.height)}
      >
        <Text style={[styles.hint, solid && { backgroundColor: SOLID_OVER_CAMERA }]}>
          Center one spot
        </Text>
      </View>
    </View>
  );
}

/** A small floating glass label, like the ones the Camera app lays over its picture. */
export function Pill({ children }: { children: ReactNode }) {
  const solid = useReduceTransparency();
  if (!isLiquidGlassAvailable() || solid) {
    const backgroundColor = solid ? SOLID_OVER_CAMERA : 'rgba(0,0,0,0.55)';
    return <View style={[styles.pill, { backgroundColor }]}>{children}</View>;
  }
  return (
    <GlassView style={styles.pill} glassEffectStyle="regular" colorScheme="dark">
      {children}
    </GlassView>
  );
}

function RoundGlass({
  label,
  icon,
  tint,
  onPress,
  disabled,
}: {
  label: string;
  icon: 'photo.on.rectangle';
  tint: ColorValue;
  onPress: () => void;
  disabled?: boolean;
}) {
  const solid = useReduceTransparency();
  const inner = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.side,
        styles.center,
        { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <SymbolView
        name={icon}
        size={22}
        tintColor={tint}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
  if (!isLiquidGlassAvailable() || solid) {
    // Over the camera a dark disc; on the plain permission screen the system card color.
    const overCamera = tint === OVER_CAMERA;
    const backgroundColor = overCamera
      ? solid
        ? SOLID_OVER_CAMERA
        : 'rgba(0,0,0,0.55)'
      : colors.card;
    return <View style={[styles.round, { backgroundColor }]}>{inner}</View>;
  }
  return (
    <GlassView
      style={styles.round}
      glassEffectStyle="regular"
      colorScheme={tint === OVER_CAMERA ? 'dark' : 'auto'}
      isInteractive
    >
      {inner}
    </GlassView>
  );
}

const styles = StyleSheet.create({
  notice: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 },
  bottom: { position: 'absolute', left: 0, right: 0, gap: 14, alignItems: 'center' },
  pill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  pillText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  guideLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guide: {
    aspectRatio: 1,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: OVER_CAMERA,
    boxShadow: CAMERA_OUTLINE,
  },
  hintContainer: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  hint: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.64)',
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
    color: OVER_CAMERA,
  },
  ring: {
    position: 'absolute',
    width: RING,
    height: RING,
    borderRadius: 12,
    borderWidth: 1.5,
    // Neutral, not Camera's yellow: that square means "focused here", and this camera can only
    // refocus the whole picture.
    borderColor: OVER_CAMERA,
    boxShadow: CAMERA_OUTLINE,
  },
  controls: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 32,
  },
  side: { width: 54, height: 54 },
  center: { alignItems: 'center', justifyContent: 'center' },
  round: { borderRadius: 27, overflow: 'hidden' },
  shutterSpace: { width: CONTROLS_HEIGHT, height: CONTROLS_HEIGHT },
  shutter: {
    width: CONTROLS_HEIGHT,
    height: CONTROLS_HEIGHT,
    borderRadius: 39,
    borderWidth: 4,
    backgroundColor: 'rgba(0,0,0,0.55)',
    boxShadow: CAMERA_OUTLINE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.65 },
  shrunk: { transform: [{ scale: 0.88 }] },
  shutterDisc: { width: 62, height: 62, borderRadius: 31 },
});

/** What VoiceOver says about zoom: an adjustment from the normal view, not a raw percentage. */
export function zoomDescription(zoom: number): string {
  const percent = Math.round(zoom * 100);
  return percent === 0 ? 'Not zoomed in' : `Zoom level ${percent} percent`;
}
