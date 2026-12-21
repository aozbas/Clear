import { ActionButton } from '@/components/action-button';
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
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const previewCenter = useRef({ x: 0, y: 0 });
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

  const ringX = useSharedValue(0);
  const ringY = useSharedValue(0);
  const ringScale = useSharedValue(1);
  const ringOpacity = useSharedValue(0);
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ringOpacity.value,
    transform: [
      { translateX: ringX.value - RING / 2 },
      { translateY: ringY.value - RING / 2 },
      { scale: ringScale.value },
    ],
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
    // Shown in the middle wherever the tap was, because the camera refocuses the whole picture.
    ringX.value = previewCenter.current.x;
    ringY.value = previewCenter.current.y;
    ringScale.value = withSequence(
      withTiming(1.3, { duration: 0 }),
      withTiming(1, { duration: 220 }),
    );
    ringOpacity.value = withSequence(
      withTiming(1, { duration: 120 }),
      withDelay(800, withTiming(0, { duration: 300 })),
    );
    Haptics.selectionAsync().catch(() => undefined);
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setAutofocus('off');
    later(50, () => setAutofocus('on'));
    later(REFOCUS_HOLD_MS, () => setAutofocus('off'));
  }

  function changeZoom(value: number) {
    const next = clamp(value);
    zoomNow.current = next;
    setZoom(next);
  }

  const pinch = Gesture.Pinch()
    .runOnJS(true)
    .onStart(() => {
      zoomAtStart.current = zoomNow.current;
    })
    .onUpdate((event) => {
      changeZoom(zoomAtStart.current + Math.log2(event.scale) * ZOOM_PER_PINCH);
    });
  const tap = Gesture.Tap()
    .runOnJS(true)
    .onEnd((event, success) => {
      if (success) refocus();
    });

  const granted = permission?.granted === true;
  const cameraOn = granted && !startFailed;
  // The notices scroll at large text sizes, and keep clear of the library button below them.
  const noticeBottom = insets.bottom + TAB_BAR_HEIGHT + 12 + CONTROLS_HEIGHT + 16;
  const canShoot = cameraOn && ready && !capturing && !disabled;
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
            ? 'Clear uses the camera only while you scan.'
            : 'Camera access is off. Turn it on in Settings, or choose a photo instead.'}
        </Text>
        {permission.canAskAgain ? (
          <ActionButton label="Allow Camera" onPress={requestPermission} />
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
          onLayout={({ nativeEvent: { layout: bounds } }) => {
            previewCenter.current = { x: bounds.width / 2, y: bounds.height / 2 };
          }}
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
            animateShutter
            onCameraReady={() => setReady(true)}
            onMountError={() => setStartFailed(true)}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <View
            pointerEvents="none"
            style={styles.guideLayer}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View style={styles.guide} />
            <Text style={styles.hint}>Center one spot</Text>
          </View>
          <Animated.View
            pointerEvents="none"
            style={[styles.ring, ringStyle]}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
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
      <View style={[styles.bottom, { bottom: insets.bottom + TAB_BAR_HEIGHT + 12 }]}>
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
            disabled={disabled || capturing}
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
                    { backgroundColor: tint, transform: [{ scale: pressed ? 0.88 : 1 }] },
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

/** A small floating glass label, like the ones the Camera app lays over its picture. */
export function Pill({ children }: { children: ReactNode }) {
  const solid = useReduceTransparency();
  if (!isLiquidGlassAvailable() || solid) {
    const backgroundColor = solid ? SOLID_OVER_CAMERA : 'rgba(0,0,0,0.55)';
    return <View style={[styles.pill, { backgroundColor }]}>{children}</View>;
  }
  return (
    <GlassView style={styles.pill} glassEffectStyle="regular">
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
        : 'rgba(0,0,0,0.45)'
      : colors.card;
    return <View style={[styles.round, { backgroundColor }]}>{inner}</View>;
  }
  return (
    <GlassView style={styles.round} glassEffectStyle="regular" isInteractive>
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
    width: '58%',
    aspectRatio: 1,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: OVER_CAMERA,
  },
  hint: {
    marginTop: 14,
    paddingHorizontal: 24,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '600',
    color: OVER_CAMERA,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowRadius: 4,
  },
  ring: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: RING,
    height: RING,
    borderRadius: 12,
    borderWidth: 1.5,
    // Neutral, not Camera's yellow: that square means "focused here", and this camera can only
    // refocus the whole picture.
    borderColor: OVER_CAMERA,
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
  shutterSpace: { width: 78, height: 78 },
  shutter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterDisc: { width: 62, height: 62, borderRadius: 31 },
});

/** What VoiceOver says about zoom: an adjustment from the normal view, not a raw percentage. */
export function zoomDescription(zoom: number): string {
  const percent = Math.round(zoom * 100);
  return percent === 0 ? 'Not zoomed in' : `Zoom level ${percent} percent`;
}
