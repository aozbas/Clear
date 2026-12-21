import { ScanOutcome } from '@/components/scan-views';
import { useScanSession } from '@/hooks/scan-session';
import { isFinished } from '@/lib/scan-flow';
import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { ScrollView } from 'react-native';

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** About how long iOS takes to slide a sheet away after a button closes it. */
export const SHEET_DISMISS_MS = 350;

/** The result sheet. However it goes away (swipe, button, tab tap), the scan starts over. */
export default function ResultSheet() {
  const scan = useScanSession();
  const finished = isFinished(scan.state);
  const { reset, setPickAfterClose } = scan;

  // Opened with nothing to show (for example from a link): go straight back to the camera.
  useEffect(() => {
    if (!finished) close();
    // Only on opening: later changes are the scan starting over after this sheet closed.
  }, []);

  // The scan starts over once the sheet is gone. A swipe has already finished when this screen
  // unmounts, but a button only starts the slide: then wait, or the photo behind the sheet would
  // vanish while the sheet is still moving.
  const byButton = useRef(false);
  const closeByButton = useCallback(() => {
    byButton.current = true;
    close();
  }, []);
  useEffect(
    () => () => {
      if (byButton.current) setTimeout(reset, SHEET_DISMISS_MS);
      else reset();
    },
    [reset],
  );

  if (!finished) return null;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 16 }}
    >
      {/* The round Close button at the top, like the sheets in Apple's own apps. */}
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button icon="xmark" accessibilityLabel="Close" onPress={closeByButton} />
      </Stack.Toolbar>
      <ScanOutcome
        scan={scan}
        onClose={closeByButton}
        onChoosePhoto={() => {
          setPickAfterClose(true);
          closeByButton();
        }}
      />
    </ScrollView>
  );
}
