import { ScanStage } from '@/components/scan-views';
import { useScanSession } from '@/hooks/scan-session';
import type { Photo } from '@/hooks/use-scan';
import { deleteCachedFile } from '@/lib/image';
import { isFinished, type ScanState } from '@/lib/scan-flow';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';

// The scan resets only once the sheet has slid away (result.tsx), so a short pause is enough.
const SHEET_CLOSE_MS = 250;

export default function ScanScreen() {
  const scan = useScanSession();
  const focused = useIsFocused();
  const focusedNow = useRef(focused);
  focusedNow.current = focused;
  const busyNow = useRef(scan.busy);
  busyNow.current = scan.busy;
  const shownFor = useRef<ScanState | null>(null);

  // A finished scan opens the result sheet once, and only while this screen is on show.
  useEffect(() => {
    if (!focused || !isFinished(scan.state) || shownFor.current === scan.state) return;
    shownFor.current = scan.state;
    router.push('/result');
  }, [focused, scan.state]);

  // Leaving the Scan tab in the middle of a scan cancels it, also while a chosen photo is still
  // loading. (The result sheet only opens after the scan has finished, so it never cancels.)
  const { cancel } = scan;
  useFocusEffect(
    useCallback(
      () => () => {
        if (busyNow.current) cancel();
      },
      [cancel],
    ),
  );

  // "Choose Photo" in the result sheet: the library opens once the sheet has finished closing.
  // iOS refuses to show the library while the sheet is still sliding away.
  const { pickAfterClose, setPickAfterClose, pickPhoto, state } = scan;
  // Kept outside the effect: clearing the flag re-runs the effect, which must not cancel the timer.
  const pickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!focused) return;
    return () => {
      // Leaving Scan cancels the request even if the sheet hasn't finished resetting yet.
      setPickAfterClose(false);
      if (pickTimer.current) clearTimeout(pickTimer.current);
      pickTimer.current = null;
    };
  }, [focused, setPickAfterClose]);
  useEffect(() => {
    if (!focused || !pickAfterClose || state.kind !== 'idle') return;
    setPickAfterClose(false);
    pickTimer.current = setTimeout(() => {
      pickTimer.current = null;
      if (focusedNow.current) void pickPhoto();
    }, SHEET_CLOSE_MS);
  }, [focused, pickAfterClose, state.kind, setPickAfterClose, pickPhoto]);

  // A photo that arrives after the person has left the tab is not scanned.
  const { capture } = scan;
  const onCapture = useCallback(
    (photo: Photo) => {
      if (focusedNow.current) void capture(photo);
      else deleteCachedFile(photo.uri);
    },
    [capture],
  );

  return <ScanStage scan={scan} focused={focused} onCapture={onCapture} />;
}
