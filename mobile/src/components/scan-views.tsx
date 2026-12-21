import { ActionButton } from '@/components/action-button';
import { GlassButton } from '@/components/glass-button';
import { Pill, ScanCamera } from '@/components/scan-camera';
import { ScoreBars, ScoreHeadline } from '@/components/score-reveal';
import { useReduceMotion } from '@/hooks/use-reduce-motion';
import type { Photo, SaveStatus, ScanController } from '@/hooks/use-scan';
import { DECLINES, displayLabel, formatScore, RESULT_LIMITS } from '@/lib/labels';
import { displayableClassScores } from '@/lib/prediction';
import type { ScanState } from '@/lib/scan-flow';
import { layout, TAB_BAR_HEIGHT, text } from '@/theme/ui';
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const CLASSIFYING = 'Classifying…';
// About how long the result sheet takes to slide up.
const SHEET_OPEN_MS = 450;
// Drawn over a photo, which has no light or dark mode.
const OVER_PHOTO = 'rgba(255,255,255,0.92)';
const SAVE_MESSAGES = {
  idle: null,
  saving: 'Saving to History on this phone…',
  saved: 'Saved to History on this phone. You can delete it any time.',
  failed: 'Could not save to History.',
};

/** What a screen reader hears on the camera screen. The result sheet speaks for itself. */
function stageAnnouncement(state: ScanState, previous: ScanState | null) {
  if (state.kind === 'uploading') return CLASSIFYING;
  if (state.kind === 'idle' && previous?.kind === 'uploading') return 'Scan cancelled.';
  return null;
}

/** The photo being classified, or the one the result sheet is about, filling the screen. */
function FrozenPhoto({ uri, label }: { uri: string | null; label: string }) {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: 'black' }]}>
      {uri ? (
        <Image
          cachePolicy="none" // the photo is not kept on disk by the image library
          enforceEarlyResizing
          autoplay={false}
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
        />
      ) : null}
    </View>
  );
}

type StageProps = {
  scan: ScanController;
  /** Whether the camera screen is the one on show; announcements wait for it. */
  focused: boolean;
  onCapture: (photo: Photo) => void;
};

/** The camera screen: the live camera, then the frozen photo while it is classified. */
export function ScanStage({ scan, focused, onCapture }: StageProps) {
  const { state } = scan;
  const insets = useSafeAreaInsets();
  const previous = useRef<ScanState | null>(null);

  useEffect(() => {
    if (!focused || state === previous.current) return;
    const message = stageAnnouncement(state, previous.current);
    previous.current = state;
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [focused, state]);

  if (state.kind === 'idle') {
    return (
      <ScanCamera
        onCapture={onCapture}
        onPickLibrary={() => void scan.pickPhoto()}
        disabled={scan.busy}
      />
    );
  }

  if (state.kind === 'uploading') {
    return (
      <View style={StyleSheet.absoluteFill}>
        <FrozenPhoto uri={state.imageUri} label="The photo being classified" />
        <View style={[styles.top, { top: insets.top + 8 }]}>
          <Pill>
            <View style={styles.row}>
              <ActivityIndicator
                color={OVER_PHOTO}
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
              <Text style={styles.pillText}>{CLASSIFYING}</Text>
            </View>
          </Pill>
        </View>
        <View style={[styles.bottom, { bottom: insets.bottom + TAB_BAR_HEIGHT + 12 }]}>
          <GlassButton
            label="Cancel"
            accessibilityHint="Returns to the camera."
            onPress={scan.cancel}
          />
        </View>
      </View>
    );
  }

  // Finished: the result sheet is on top; the photo it is about stays behind it.
  // The full photo when there is one, so the picture does not soften as the sheet opens.
  const shown =
    scan.state.kind !== 'idle' && scan.state.imageUri ? scan.state.imageUri : scan.previewUri;
  return (
    <FrozenPhoto
      uri={shown}
      label={isSimulated(state) ? 'Photo for a simulated result' : 'The photo that was checked'}
    />
  );
}

function isSimulated(state: ScanState): boolean {
  if (state.kind === 'result') return state.response.mode === 'mock';
  return state.kind === 'abstained' && state.mode === 'mock';
}

type OutcomeProps = {
  scan: ScanController;
  /** Closes the sheet; the scan starts over once it is gone. */
  onClose: () => void;
  /** Closes the sheet, then opens the photo library. */
  onChoosePhoto: () => void;
};

/** After a declined photo or an error: back to the camera, or straight to the library. */
function TryAgainButtons({ onClose, onChoosePhoto }: Omit<OutcomeProps, 'scan'>) {
  return (
    <View style={layout.buttons}>
      <ActionButton
        label="Try Again"
        accessibilityHint="Returns to the camera."
        onPress={onClose}
      />
      <ActionButton label="Choose Photo" kind="plain" onPress={onChoosePhoto} />
    </View>
  );
}

/**
 * Puts the screen reader on the sheet's summary once the sheet is up, so it is read first.
 * Returns the summary's ref and whether that has happened yet.
 */
function useFocusFirst() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (ref.current) AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
      setPlaced(true);
    }, SHEET_OPEN_MS);
    return () => clearTimeout(timer);
  }, []);
  return [ref, placed] as const;
}

/** The result sheet: the outcome of the scan in plain words, then the way back to the camera. */
export function ScanOutcome({ scan, onClose, onChoosePhoto }: OutcomeProps) {
  const { state, saveStatus } = scan;
  const simulated = isSimulated(state);
  const animated = !useReduceMotion();
  const [first, focusPlaced] = useFocusFirst();
  const announcedSave = useRef<SaveStatus>('idle');

  // "Saved" or "Could not save" is spoken after the result itself, never before it.
  useEffect(() => {
    if (simulated || !focusPlaced || saveStatus === announcedSave.current) return;
    announcedSave.current = saveStatus;
    if (saveStatus === 'saved' || saveStatus === 'failed') {
      AccessibilityInfo.announceForAccessibilityWithOptions(SAVE_MESSAGES[saveStatus], {
        queue: true,
      });
    }
  }, [focusPlaced, saveStatus, simulated]);

  if (state.kind === 'result') {
    const { response } = state;
    const scores = displayableClassScores(response);
    const label = displayLabel(response.label);
    const score = response.model_score ?? 0;
    return (
      <>
        <View
          ref={first}
          accessible
          accessibilityRole="header"
          accessibilityLabel={
            simulated
              ? `Simulated result. No model ran. ${label}. ${formatScore(score, true)} simulated score.`
              : `Experimental result, not a diagnosis. ${label}. ${formatScore(score, true)} model score.`
          }
          style={styles.summary}
        >
          <Text style={text.eyebrow}>{simulated ? 'Simulated result' : 'Experimental result'}</Text>
          <Text style={[text.title, { fontSize: 30 }]} selectable>
            {label}
          </Text>
          <ScoreHeadline score={score} animated={animated} simulated={simulated} />
        </View>
        <View style={layout.card}>
          <Text style={text.title} accessibilityRole="header">
            What this means
          </Text>
          <Text style={text.body}>
            {simulated
              ? 'No model ran. The category and scores are invented examples unrelated to this photo. This result is never saved to History.'
              : RESULT_LIMITS}
          </Text>
        </View>
        {scores ? (
          <View style={layout.card}>
            <Text style={text.title} accessibilityRole="header">
              {simulated ? 'Simulated scores' : 'All categories'}
            </Text>
            <ScoreBars rows={scores} animated={animated} simulated={simulated} />
          </View>
        ) : null}
        {!simulated && SAVE_MESSAGES[saveStatus] ? (
          <Text style={text.caption}>{SAVE_MESSAGES[saveStatus]}</Text>
        ) : null}
        <ActionButton label="Scan Another Photo" onPress={onClose} />
      </>
    );
  }

  const { title, message } =
    state.kind === 'abstained'
      ? DECLINES[state.outcome]
      : { title: 'Could not finish', message: state.kind === 'error' ? state.message : '' };
  return (
    <>
      <View
        ref={first}
        accessible
        accessibilityRole="header"
        accessibilityLabel={`${simulated ? 'Simulated result. No model ran. ' : ''}${title}. ${message}`}
        style={styles.summary}
      >
        {simulated ? <Text style={text.eyebrow}>Simulated result. No model ran.</Text> : null}
        <Text style={[text.title, { fontSize: 26 }]}>{title}</Text>
        <Text style={text.body} selectable>
          {message}
        </Text>
      </View>
      {state.kind === 'error' && state.canOpenSettings ? (
        <ActionButton
          label="Open Settings"
          kind="secondary"
          onPress={() => Linking.openSettings()}
        />
      ) : null}
      <TryAgainButtons onClose={onClose} onChoosePhoto={onChoosePhoto} />
    </>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  bottom: { position: 'absolute', left: 24, right: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pillText: { fontSize: 15, fontWeight: '600', color: OVER_PHOTO },
  summary: { gap: 6, paddingTop: 4 },
});
