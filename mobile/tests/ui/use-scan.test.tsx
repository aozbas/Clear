import { useScan } from '@/hooks/use-scan';
import { predictImage } from '@/lib/api';
import type { ApiResult } from '@/lib/api-response';
import { history } from '@/lib/history-storage';
import { deleteCachedFile, makePreview, prepareForUpload } from '@/lib/image';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import {
  CLASSIFICATION,
  SCORES,
  UNCERTAIN,
  UNSUPPORTED,
  type createMemoryHistory,
} from './fixtures';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
}));
jest.mock('@/lib/api', () => ({
  predictImage: jest.fn(),
  CancelledError: class CancelledError extends Error {},
}));
jest.mock('@/lib/image', () => ({
  prepareForUpload: jest.fn(),
  makePreview: jest.fn(),
  deleteCachedFile: jest.fn(),
}));
jest.mock('@/lib/history-storage', () => require('./fixtures').createMemoryHistory());

const picker = jest.mocked(ImagePicker);
const predict = jest.mocked(predictImage);
const prepare = jest.mocked(prepareForUpload);
const preview = jest.mocked(makePreview);
const realSave = history.save;
const save = jest.spyOn(history, 'save');
const deleted = jest.mocked(deleteCachedFile);

const PICKED = 'file:///cache/picked.jpg';
const PREPARED = 'file:///cache/prepared.jpg';
const PREVIEW = 'file:///cache/preview.jpg';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  picker.launchImageLibraryAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri: PICKED, width: 3000, height: 2000 }],
  } as never);
  prepare.mockResolvedValue({ uri: PREPARED, width: 1280, height: 853 });
  preview.mockResolvedValue({ uri: PREVIEW, width: 512, height: 341 });
  predict.mockResolvedValue({ ok: true, response: CLASSIFICATION });
  save.mockResolvedValue({} as never);
});

async function runScan() {
  const hook = await renderHook(() => useScan());
  await act(async () => {
    await hook.result.current.pickPhoto();
  });
  return hook;
}

describe('scanning a photo', () => {
  test('a simulated answer is shown without creating or saving a preview', async () => {
    predict.mockResolvedValue({
      ok: true,
      response: {
        ...CLASSIFICATION,
        mode: 'mock',
        model_version: 'mock',
        result_type: 'simulated_classification',
      },
    });
    const { result } = await runScan();
    expect(result.current.state).toMatchObject({ kind: 'result', response: { mode: 'mock' } });
    expect(result.current.saveStatus).toBe('idle');
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledWith(PREPARED);
  });

  test('Delete All also cancels a save waiting on preview creation', async () => {
    const { state } = jest.requireMock('@/lib/history-storage') as ReturnType<
      typeof createMemoryHistory
    >;
    await realSave({ previewUri: PREVIEW, label: 'nevus', score: 0.9, modelVersion: 'test-model' });
    const delayed = deferred<Awaited<ReturnType<typeof makePreview>>>();
    preview.mockReturnValueOnce(delayed.promise);
    save.mockImplementation(realSave);
    const { result } = await renderHook(() => useScan());
    let scan!: Promise<void>;
    await act(async () => {
      scan = result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.state.kind).toBe('result'));
    expect(state.images.size).toBe(1);
    await history.clear();
    await act(async () => {
      delayed.resolve({ uri: PREVIEW, width: 512, height: 341 });
      await scan;
    });
    expect(await history.list()).toEqual([]);
    expect(state.images.size).toBe(0);
    expect(save).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledWith(PREVIEW);
    expect(deleted).toHaveBeenCalledWith(PREPARED);
    // Future scans still save normally.
    await act(async () => {
      await result.current.pickPhoto();
    });
    expect((await history.list()).length).toBe(1);
    await history.clear();
  });
  test('a good result is shown, saved to History with its scores, and temp files are removed', async () => {
    const { result } = await runScan();

    expect(result.current.state.kind).toBe('result');
    expect(result.current.saveStatus).toBe('saved');
    // History has its own copy, so the temporary preview is already gone.
    expect(result.current.previewUri).toBeNull();
    expect(deleted).toHaveBeenCalledWith(PREVIEW);
    expect(save).toHaveBeenCalledWith({
      previewUri: PREVIEW,
      label: 'nevus',
      score: 0.9,
      modelVersion: 'test-model',
      classScores: SCORES,
    });
    // The upload copy goes at once; the chosen photo stays behind the result until it closes.
    expect(deleted).toHaveBeenCalledWith(PREPARED);
    expect(deleted).not.toHaveBeenCalledWith(PICKED);
    expect(result.current.state).toMatchObject({ imageUri: PICKED });

    await act(async () => {
      result.current.reset();
    });
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test('leaving the tab with a result on screen deletes the photo behind it', async () => {
    const hook = await runScan();
    expect(deleted).not.toHaveBeenCalledWith(PICKED);

    await act(async () => {
      await hook.unmount();
    });
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test('a second scan without closing the first deletes the first photo', async () => {
    const { result } = await runScan();
    picker.launchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///cache/second.jpg', width: 3000, height: 2000 }],
    } as never);

    await act(async () => {
      await result.current.pickPhoto();
    });
    expect(deleted).toHaveBeenCalledWith(PICKED);
    expect(deleted).not.toHaveBeenCalledWith('file:///cache/second.jpg');
  });

  test('requests the original file but uploads only the bounded JPEG', async () => {
    await runScan();

    expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsEditing: false,
        preferredAssetRepresentationMode: 'current',
        quality: 1,
      }),
    );
    expect(predict).toHaveBeenCalledWith(PREPARED, expect.any(AbortSignal));
    expect(prepare).toHaveBeenCalledWith(PICKED);
    expect(preview).toHaveBeenCalledWith(PREPARED);
  });

  test('a photo from the built-in camera goes through the same steps, and is deleted after', async () => {
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      await result.current.capture({ uri: PICKED, width: 3024, height: 4032 });
    });

    expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledWith(PICKED);
    expect(result.current.state.kind).toBe('result');
    await act(async () => {
      result.current.reset();
    });
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test.each([
    ['uncertain', UNCERTAIN, 'classifier_uncertain'],
    ['unsupported', UNSUPPORTED, 'unsupported_image'],
  ] as const)(
    '%s answers are shown as abstentions and never saved',
    async (_n, response, outcome) => {
      predict.mockResolvedValue({ ok: true, response });

      const { result } = await runScan();

      expect(result.current.state).toMatchObject({ kind: 'abstained', outcome });
      expect(save).not.toHaveBeenCalled();
      expect(result.current.saveStatus).toBe('idle');
    },
  );

  test('the upload copy is deleted as soon as the preview is made, not after the save', async () => {
    const saved = deferred<never>();
    save.mockReturnValue(saved.promise);
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.saveStatus).toBe('saving'));

    expect(deleted).toHaveBeenCalledWith(PREPARED);

    await act(async () => {
      saved.resolve({} as never);
      await saved.promise;
    });
  });

  test('a declined photo or a failed request makes no preview copy at all', async () => {
    predict.mockResolvedValue({ ok: true, response: UNSUPPORTED });
    await runScan();
    predict.mockResolvedValue({ ok: false, message: 'No.' } as never);
    await runScan();

    expect(preview).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledWith(PREPARED);
  });

  test('a failed request becomes an error with the plain message', async () => {
    predict.mockResolvedValue({ ok: false, message: 'Could not reach the classifier.' });

    const { result } = await runScan();

    expect(result.current.state).toMatchObject({
      kind: 'error',
      message: 'Could not reach the classifier.',
    });
    expect(save).not.toHaveBeenCalled();
    // The photo stays behind the error sheet, so the person sees which photo failed.
    expect(result.current.state).toMatchObject({ imageUri: PICKED });
    await act(async () => {
      result.current.reset();
    });
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test('an unexpected crash becomes a plain error, not a frozen screen', async () => {
    prepare.mockRejectedValue(new Error('disk full'));

    const { result } = await runScan();

    expect(result.current.state).toMatchObject({ kind: 'error' });
    expect(result.current.busy).toBe(false);
  });

  test('if History cannot save, the result still shows and the person is told', async () => {
    save.mockRejectedValue(new Error('storage full'));

    const { result } = await runScan();

    expect(result.current.state.kind).toBe('result');
    expect(result.current.saveStatus).toBe('failed');
  });

  test('without a preview there is nothing to save, and the person is told', async () => {
    preview.mockRejectedValue(new Error('cannot render'));

    const { result } = await runScan();

    expect(result.current.state.kind).toBe('result');
    expect(result.current.saveStatus).toBe('failed');
    expect(save).not.toHaveBeenCalled();
  });
});

describe('before a photo is chosen', () => {
  test('closing the picker changes nothing and sends nothing', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null } as never);

    const { result } = await runScan();

    expect(result.current.state.kind).toBe('idle');
    expect(predict).not.toHaveBeenCalled();
  });

  test('a picker that throws shows a plain error', async () => {
    picker.launchImageLibraryAsync.mockRejectedValue(new Error('native failure'));

    const { result } = await runScan();

    expect(result.current.state).toMatchObject({ kind: 'error' });
  });

  test('a second tap while the first photo is still being chosen is ignored', async () => {
    const gate = deferred<unknown>();
    picker.launchImageLibraryAsync.mockReturnValue(gate.promise as never);
    const { result } = await renderHook(() => useScan());

    await act(async () => {
      void result.current.pickPhoto();
      void result.current.pickPhoto();
    });
    gate.resolve({ canceled: true, assets: null });
    await act(async () => {
      await gate.promise;
    });

    expect(picker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
  });
});

describe('cancelling and starting over', () => {
  test('Cancel returns to idle, and a late answer cannot bring a result back', async () => {
    const answer = deferred<ApiResult>();
    predict.mockReturnValue(answer.promise);
    const { result } = await renderHook(() => useScan());

    await act(async () => {
      void result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.state.kind).toBe('uploading'));
    await act(async () => {
      result.current.cancel();
    });
    expect(result.current.state.kind).toBe('idle');

    await act(async () => {
      answer.resolve({ ok: true, response: CLASSIFICATION });
      await answer.promise;
    });

    expect(result.current.state.kind).toBe('idle');
    expect(save).not.toHaveBeenCalled();
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test('after Cancel a new photo can be scanned at once', async () => {
    const answer = deferred<ApiResult>();
    predict.mockReturnValueOnce(answer.promise);
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.state.kind).toBe('uploading'));
    await act(async () => {
      result.current.cancel();
    });

    await act(async () => {
      await result.current.pickPhoto();
    });

    expect(result.current.state.kind).toBe('result');
  });

  test('leaving the tab while History is saving keeps the preview until the save ends', async () => {
    const saved = deferred<never>();
    save.mockReturnValue(saved.promise);
    const { result, unmount } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.saveStatus).toBe('saving'));

    await act(async () => {
      await unmount();
    });
    expect(deleted).not.toHaveBeenCalledWith(PREVIEW);

    await act(async () => {
      saved.resolve({} as never);
      await saved.promise;
    });

    await waitFor(() => expect(deleted).toHaveBeenCalledWith(PREVIEW));
  });

  test('"Scan another photo" clears the result and deletes the photo shown behind it', async () => {
    const { result } = await runScan();
    expect(deleted).not.toHaveBeenCalledWith(PICKED);

    await act(async () => {
      result.current.reset();
    });

    expect(result.current.state.kind).toBe('idle');
    expect(result.current.previewUri).toBeNull();
    expect(result.current.saveStatus).toBe('idle');
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });
});

describe('the result sheet and leaving the tab', () => {
  test('closing the result while History is saving starts over once the save ends', async () => {
    const saved = deferred<never>();
    save.mockReturnValue(saved.promise);
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });
    await waitFor(() => expect(result.current.saveStatus).toBe('saving'));

    await act(async () => {
      result.current.reset();
    });
    // Not yet: the save still needs the preview file.
    expect(result.current.state.kind).toBe('result');
    expect(deleted).not.toHaveBeenCalledWith(PREVIEW);

    await act(async () => {
      saved.resolve({} as never);
      await saved.promise;
    });

    await waitFor(() => expect(result.current.state.kind).toBe('idle'));
    expect(result.current.previewUri).toBeNull();
    expect(deleted).toHaveBeenCalledWith(PREVIEW);
  });

  test('while a chosen photo is still loading the scan counts as busy, and Cancel drops it', async () => {
    const chosen = deferred<ImagePicker.ImagePickerResult>();
    picker.launchImageLibraryAsync.mockReturnValue(chosen.promise);
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });
    expect(result.current.busy).toBe(true);
    expect(result.current.state.kind).toBe('idle');

    await act(async () => {
      result.current.cancel();
    });
    expect(result.current.busy).toBe(false);

    await act(async () => {
      chosen.resolve({
        canceled: false,
        assets: [{ uri: PICKED, width: 3000, height: 2000 }],
      } as never);
      await chosen.promise;
    });

    expect(predict).not.toHaveBeenCalled();
    expect(result.current.state.kind).toBe('idle');
    expect(deleted).toHaveBeenCalledWith(PICKED);
  });

  test('a camera photo taken while another is still being handled is deleted, not used', async () => {
    const chosen = deferred<ImagePicker.ImagePickerResult>();
    picker.launchImageLibraryAsync.mockReturnValue(chosen.promise);
    const { result } = await renderHook(() => useScan());
    await act(async () => {
      void result.current.pickPhoto();
    });

    await act(async () => {
      await result.current.capture({ uri: 'file:///cache/camera.jpg', width: 3024, height: 4032 });
    });

    expect(deleted).toHaveBeenCalledWith('file:///cache/camera.jpg');
    expect(prepare).not.toHaveBeenCalled();
  });

  test.each([
    ['a result', () => predict.mockResolvedValue({ ok: true, response: CLASSIFICATION })],
    ['a declined photo', () => predict.mockResolvedValue({ ok: true, response: UNSUPPORTED })],
    ['a failed request', () => predict.mockResolvedValue({ ok: false, message: 'No.' } as never)],
    ['a picker that throws', () => picker.launchImageLibraryAsync.mockRejectedValue(new Error())],
  ])('%s gives exactly one soft tap, never a success or warning buzz', async (_name, arrange) => {
    arrange();
    await runScan();

    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.impactAsync).toHaveBeenCalledWith('soft');
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  });
});
