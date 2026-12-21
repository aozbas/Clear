import { CancelledError, predictImage } from '@/lib/api';
import { history } from '@/lib/history-storage';
import { deleteCachedFile, makePreview, prepareForUpload } from '@/lib/image';
import { INITIAL_SCAN_STATE, isBusy, isFinished, scanReducer } from '@/lib/scan-flow';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

/** A photo from the built-in camera or the library, before it is prepared for upload. */
export type Photo = { uri: string; width: number; height: number };
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed';

type Chosen =
  | { kind: 'chosen'; uri: string }
  | { kind: 'canceled' }
  | { kind: 'blocked'; message: string; canOpenSettings: boolean };

/** The photo library. The built-in camera (components/scan-camera.tsx) hands its photo to capture(). */
async function chooseFromLibrary(): Promise<Chosen> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: false,
      // Let the iOS picker copy the file directly. The bounded decoder handles conversion.
      allowsEditing: false,
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      quality: 1,
    });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return { kind: 'canceled' };
    return { kind: 'chosen', uri: asset.uri };
  } catch {
    return {
      kind: 'blocked',
      message: 'The photo could not be opened. Try again.',
      canOpenSettings: false,
    };
  }
}

/**
 * The same soft tap for every finished scan. A success or warning buzz would sound like good or bad
 * news, and the model's output is neither.
 */
function settle() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
}

/** Everything the Scan screen needs: the state, the buttons' actions, and tidy-up of temp files. */
export function useScan() {
  const [state, dispatch] = useReducer(scanReducer, INITIAL_SCAN_STATE);
  const [previewUri, setPreviewUriState] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  // A photo is being chosen or loaded (for example from iCloud) and is not uploading yet.
  const [choosing, setChoosing] = useState(false);

  const run = useRef(0); // changes whenever a scan starts or is cancelled, so old runs go quiet
  const inFlight = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const previewRef = useRef<string | null>(null);
  const saving = useRef(false);
  const unmounted = useRef(false);
  // The result was closed while its save to History was still running: start over once it ends.
  const resetWhenDone = useRef(false);
  // The photo that was checked stays behind the result sheet at full quality until the sheet closes.
  const shownPhoto = useRef<string | null>(null);
  const dropShownPhoto = useCallback(() => {
    deleteCachedFile(shownPhoto.current);
    shownPhoto.current = null;
  }, []);

  const setPreview = useCallback((uri: string | null) => {
    deleteCachedFile(previewRef.current);
    previewRef.current = uri;
    setPreviewUriState(uri);
  }, []);

  const cancel = useCallback(() => {
    run.current += 1;
    inFlight.current = false;
    controller.current?.abort();
    controller.current = null;
    setChoosing(false);
    dispatch({ type: 'cancelled' });
  }, []);

  const startOver = useCallback(() => {
    resetWhenDone.current = false;
    dropShownPhoto();
    setPreview(null);
    setSaveStatus('idle');
    dispatch({ type: 'reset' });
  }, [setPreview, dropShownPhoto]);

  /** Back to the camera. While the save to History is still running, this happens when it ends. */
  const reset = useCallback(() => {
    if (inFlight.current) {
      resetWhenDone.current = true;
      return;
    }
    startOver();
  }, [startOver]);

  // One soft tap whenever a scan finishes, whatever the outcome.
  const finished = isFinished(state);
  useEffect(() => {
    if (finished) settle();
  }, [finished, state]);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      run.current += 1;
      controller.current?.abort();
      // A save that is still running needs the preview file. It is deleted when that save ends.
      if (!saving.current) deleteCachedFile(previewRef.current);
      deleteCachedFile(shownPhoto.current);
    };
  }, []);

  const scanWith = useCallback(
    async (getPhoto: () => Promise<Chosen>) => {
      if (inFlight.current) return;
      inFlight.current = true;
      resetWhenDone.current = false;
      const myRun = (run.current += 1);
      // Delete All must also cover a scan whose preview is still being prepared.
      const historyGeneration = history.generation;
      const stale = () => run.current !== myRun;
      let pickedUri: string | null = null;
      let preparedUri: string | null = null;

      try {
        setChoosing(true);
        let chosen: Chosen;
        try {
          chosen = await getPhoto();
        } finally {
          if (!stale()) setChoosing(false);
        }
        if (stale()) {
          // The scan was cancelled while the photo was being chosen: the copy is not needed.
          if (chosen.kind === 'chosen') deleteCachedFile(chosen.uri);
          return;
        }
        if (chosen.kind === 'canceled') return;
        if (chosen.kind === 'blocked') {
          setPreview(null);
          setSaveStatus('idle');
          dispatch({
            type: 'blocked',
            message: chosen.message,
            canOpenSettings: chosen.canOpenSettings,
          });
          return;
        }

        dropShownPhoto();
        pickedUri = chosen.uri;
        const abort = new AbortController();
        controller.current = abort;
        setPreview(null);
        setSaveStatus('idle');
        dispatch({ type: 'started', imageUri: chosen.uri });

        const photo = await prepareForUpload(chosen.uri);
        preparedUri = photo.uri;
        if (stale()) return;

        const result = await predictImage(photo.uri, abort.signal);
        if (stale()) return;

        if (!result.ok) {
          dispatch({ type: 'failed', message: result.message });
          return;
        }

        dispatch({ type: 'succeeded', response: result.response });
        const { response } = result;
        if (
          response.mode !== 'model' ||
          response.outcome !== 'classification_available' ||
          response.label === null ||
          response.model_score === null
        ) {
          return;
        }

        // The small copy History keeps, made only for a result that is saved. It is the upload
        // copy's last use, so that copy goes at once; the preview goes as soon as History has it.
        let preview: { uri: string } | null = null;
        try {
          preview = await makePreview(photo.uri);
        } catch {
          preview = null;
        }
        deleteCachedFile(preparedUri);
        preparedUri = null;
        if (stale() || historyGeneration !== history.generation) {
          deleteCachedFile(preview?.uri);
          return;
        }
        if (!preview) {
          setSaveStatus('failed');
          return;
        }
        setPreview(preview.uri);
        setSaveStatus('saving');
        saving.current = true;
        try {
          await history.save({
            previewUri: preview.uri,
            label: response.label,
            score: response.model_score,
            modelVersion: response.model_version,
            classScores: response.class_scores ?? null,
          });
          if (!stale()) setSaveStatus('saved');
        } catch {
          if (!stale()) setSaveStatus('failed');
        } finally {
          saving.current = false;
          // History has its own copy now (or the save failed): this one is no longer needed.
          if (unmounted.current) deleteCachedFile(previewRef.current);
          else setPreview(null);
        }
      } catch (error) {
        if (error instanceof CancelledError || stale()) return;
        dispatch({ type: 'failed', message: 'Something went wrong. Try again.' });
      } finally {
        // The chosen photo and the upload copy are temporary. The photo library is never touched.
        // A finished scan keeps the chosen photo on screen behind its sheet; it goes when the sheet does.
        if (stale() || unmounted.current) deleteCachedFile(pickedUri);
        else shownPhoto.current = pickedUri;
        deleteCachedFile(preparedUri);
        if (!stale()) {
          controller.current = null;
          inFlight.current = false;
          if (resetWhenDone.current && !unmounted.current) startOver();
        }
      }
    },
    [setPreview, startOver, dropShownPhoto],
  );

  const pickPhoto = useCallback(() => scanWith(chooseFromLibrary), [scanWith]);
  const capture = useCallback(
    (photo: Photo) => {
      // A photo taken while another is still being handled is not used, so it is deleted at once.
      if (inFlight.current) {
        deleteCachedFile(photo.uri);
        return Promise.resolve();
      }
      return scanWith(async () => ({ kind: 'chosen' as const, uri: photo.uri }));
    },
    [scanWith],
  );

  return {
    state,
    previewUri,
    saveStatus,
    busy: isBusy(state) || choosing,
    pickPhoto,
    capture,
    cancel,
    reset,
  };
}

export type ScanController = ReturnType<typeof useScan>;
