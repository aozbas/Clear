import ResultSheet from '@/app/(tabs)/(scan)/result';
import ScanScreen from '@/app/(tabs)/(scan)/index';
import { ScanOutcome, ScanStage } from '@/components/scan-views';
import { ScanProvider } from '@/hooks/scan-session';
import { useScan, type ScanController } from '@/hooks/use-scan';
import { deleteCachedFile } from '@/lib/image';
import type { ScanState } from '@/lib/scan-flow';
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { CLASSIFICATION, SCORES } from './fixtures';
import { requestPermission, setCameraPermission, takePicture } from './mocks/expo-camera';
import { setReducedMotion } from './mocks/reanimated';
import type { ReactNode } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { Gesture, GestureHandlerRootView } from 'react-native-gesture-handler';

jest.mock('@/hooks/use-scan', () => ({ useScan: jest.fn() }));
jest.mock('@/lib/image', () => ({ deleteCachedFile: jest.fn() }));

/** The app wraps every screen in this (src/app/_layout.tsx); the camera's gestures need it. */
function Root({ children }: { children: ReactNode }) {
  return <GestureHandlerRootView style={{ flex: 1 }}>{children}</GestureHandlerRootView>;
}

jest.useFakeTimers();

function controller(state: ScanState, overrides: Partial<ScanController> = {}): ScanController {
  return {
    state,
    previewUri: 'file:///cache/preview.jpg',
    saveStatus: 'idle',
    busy: state.kind === 'uploading',
    pickPhoto: jest.fn(),
    capture: jest.fn(),
    cancel: jest.fn(),
    reset: jest.fn(),
    ...overrides,
  };
}

const RESULT: ScanState = { kind: 'result', imageUri: 'file:///x.jpg', response: CLASSIFICATION };

function renderStage(scan: ScanController) {
  return render(
    <Root>
      <ScanStage scan={scan} focused onCapture={scan.capture} />
    </Root>,
  );
}

function renderSheet(scan: ScanController, onClose = jest.fn(), onChoosePhoto = jest.fn()) {
  return render(
    <Root>
      <ScanOutcome scan={scan} onClose={onClose} onChoosePhoto={onChoosePhoto} />
    </Root>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  setCameraPermission({ granted: true, canAskAgain: true });
  setReducedMotion(true);
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
});

function motionListener() {
  const calls = jest.mocked(AccessibilityInfo.addEventListener).mock.calls;
  const listeners = calls.filter(([event]) => event === 'reduceMotionChanged');
  expect(listeners).toHaveLength(1);
  return listeners[0][1];
}

describe('Scan tab: the full-screen camera', () => {
  test('the shutter respects Reduce Motion changes since launch and while the camera is open', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false);
    await renderStage(controller({ kind: 'idle' }));
    const camera = screen.getByTestId('camera-zoom-0', { includeHiddenElements: true });
    expect(camera).toHaveProp('animateShutter', true);
    const change = motionListener();
    await act(async () => change(true));
    expect(camera).toHaveProp('animateShutter', false);
    await act(async () => change(false));
    expect(camera).toHaveProp('animateShutter', true);
  });

  test('the camera guide stays centered as a large hint moves above it on a small screen', async () => {
    await renderStage(controller({ kind: 'idle' }));
    const circle = screen.getByTestId('camera-guide', { includeHiddenElements: true });
    const hint = screen.getByText('Center one spot', { includeHiddenElements: true });
    const layer = circle.parent!;
    const caption = hint.parent!;
    expect(layer).toHaveStyle({ justifyContent: 'center', alignItems: 'center' });
    expect(circle).toHaveStyle({ aspectRatio: 1, boxShadow: expect.any(String) });
    expect(hint).toHaveStyle({ backgroundColor: expect.any(String) });
    await fireEvent(layer, 'layout', { nativeEvent: { layout: { width: 300, height: 800 } } });
    await fireEvent(caption, 'layout', { nativeEvent: { layout: { height: 30 } } });
    expect(circle).toHaveStyle({ width: 174 });
    expect(caption).toHaveStyle({ position: 'absolute', top: 501 });

    await fireEvent(layer, 'layout', { nativeEvent: { layout: { width: 300, height: 568 } } });
    await fireEvent(caption, 'layout', { nativeEvent: { layout: { height: 180 } } });
    expect(circle).toHaveStyle({ width: 148 });
    expect(caption).toHaveStyle({ position: 'absolute', bottom: 372 });
  });

  test.each([true, false])(
    'pinch, tap and VoiceOver actions share the shutter lock (busy %s)',
    async (busy) => {
      const race = jest.spyOn(Gesture, 'Race');
      try {
        await renderStage(controller({ kind: 'idle' }, { busy }));
        const gesture = expect.objectContaining({
          config: expect.objectContaining({ enabled: !busy }),
        });
        expect(race).toHaveBeenLastCalledWith(gesture, gesture);
        const camera = screen.getByRole('adjustable');
        await fireEvent(camera, 'accessibilityAction', {
          nativeEvent: { actionName: 'increment' },
        });
        expect(camera).toHaveAccessibilityValue({
          text: busy ? 'Not zoomed in' : 'Zoom level 10 percent',
        });
      } finally {
        race.mockRestore();
      }
    },
  );

  test('exposes the camera, shutter and photo library by their roles and names', async () => {
    jest.mocked(useScan).mockReturnValue(controller({ kind: 'idle' }));
    await render(
      <Root>
        <ScanProvider>
          <ScanScreen />
        </ScanProvider>
      </Root>,
    );

    const camera = screen.getByRole('adjustable', {
      name: 'Camera. Center one skin spot in the circle.',
    });
    expect(camera).toHaveAccessibilityValue({ text: 'Not zoomed in' });
    expect(screen.getByRole('button', { name: 'Take photo' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();
    await fireEvent(camera, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(
      screen.getByTestId('camera-zoom-0.1', { includeHiddenElements: true }),
    ).toBeOnTheScreen();
    expect(camera).toHaveAccessibilityValue({ text: 'Zoom level 10 percent' });
  });

  test('idle: shows the camera with its guide and no banner, and the shutter sends the photo on', async () => {
    const scan = controller({ kind: 'idle' });
    const user = userEvent.setup();
    await renderStage(scan);

    expect(screen.getByLabelText(/Center one skin spot/)).toBeOnTheScreen();
    expect(screen.getByText('Center one spot', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.queryByText(/not a diagnosis/i)).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Take photo' }));

    expect(takePicture).toHaveBeenCalledWith({ quality: 1 });
    expect(scan.capture).toHaveBeenCalledWith({
      uri: 'file:///cache/camera.jpg',
      width: 3024,
      height: 4032,
    });
  });

  test('a photo taken just before leaving the tab is not scanned, even after coming back', async () => {
    const { setScreenFocused } = jest.requireMock('expo-router') as {
      setScreenFocused: (focused: boolean) => void;
    };
    const { deleteCachedFile } = jest.requireMock('@/lib/image') as { deleteCachedFile: jest.Mock };
    let deliver: (picture: { uri: string; width: number; height: number }) => void = () => {};
    takePicture.mockImplementationOnce(() => new Promise((resolve) => (deliver = resolve)));
    const scan = controller({ kind: 'idle' });
    const user = userEvent.setup();
    await renderStage(scan);

    try {
      await user.press(screen.getByRole('button', { name: 'Take photo' }));
      await act(async () => setScreenFocused(false));
      await act(async () => setScreenFocused(true));
      await act(async () => deliver({ uri: 'file:///cache/late.jpg', width: 3024, height: 4032 }));
    } finally {
      await act(async () => setScreenFocused(true));
    }

    expect(scan.capture).not.toHaveBeenCalled();
    expect(deleteCachedFile).toHaveBeenCalledWith('file:///cache/late.jpg');
  });

  test('a photo that arrives after the camera has closed is not scanned', async () => {
    const { deleteCachedFile } = jest.requireMock('@/lib/image') as { deleteCachedFile: jest.Mock };
    let deliver: (picture: { uri: string; width: number; height: number }) => void = () => {};
    takePicture.mockImplementationOnce(() => new Promise((resolve) => (deliver = resolve)));
    const scan = controller({ kind: 'idle' });
    const user = userEvent.setup();
    const view = await renderStage(scan);

    await user.press(screen.getByRole('button', { name: 'Take photo' }));
    await view.unmount();
    await act(async () => deliver({ uri: 'file:///cache/gone.jpg', width: 3024, height: 4032 }));

    expect(scan.capture).not.toHaveBeenCalled();
    expect(deleteCachedFile).toHaveBeenCalledWith('file:///cache/gone.jpg');
  });

  test('idle: "Choose Photo" opens the library instead', async () => {
    const scan = controller({ kind: 'idle' });
    const user = userEvent.setup();
    await renderStage(scan);

    await user.press(screen.getByRole('button', { name: 'Choose Photo' }));

    expect(scan.pickPhoto).toHaveBeenCalledTimes(1);
    expect(takePicture).not.toHaveBeenCalled();
  });

  test('Use Camera explains the permission prompt and leaves the library available', async () => {
    setCameraPermission({ granted: false, canAskAgain: true });
    const user = userEvent.setup();
    await renderStage(controller({ kind: 'idle' }));

    // No dead shutter while there is no camera, like Camera's own permission screen.
    expect(screen.queryByRole('button', { name: 'Take photo' })).not.toBeOnTheScreen();
    expect(screen.queryByText(/not stored/)).not.toBeOnTheScreen();
    const camera = screen.getByRole('button', { name: 'Use Camera' });
    expect(camera).toHaveProp('accessibilityHint', 'Opens the iOS camera permission prompt.');
    expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();
    await user.press(camera);

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();
  });

  test('a camera turned off in Settings offers Open Settings, and the library still works', async () => {
    setCameraPermission({ granted: false, canAskAgain: false });
    await renderStage(controller({ kind: 'idle' }));

    expect(screen.getByText(/Camera access is off/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Open Settings' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Use Camera' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();
  });

  test('turning the camera on in Settings takes effect on returning to the app', async () => {
    const { getPermission } = jest.requireMock('expo-camera') as { getPermission: jest.Mock };
    const listeners: ((state: string) => void)[] = [];
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.push(listener as (state: string) => void);
        return { remove: jest.fn() } as never;
      });
    try {
      setCameraPermission({ granted: false, canAskAgain: false });
      await renderStage(controller({ kind: 'idle' }));
      getPermission.mockClear();

      await act(async () => {
        listeners.forEach((listener) => listener('active'));
      });
      expect(getPermission).toHaveBeenCalledTimes(1);
    } finally {
      appState.mockRestore();
    }
  });

  test('a camera that cannot start says so, offers Try Again, and the library still works', async () => {
    const { setCameraFailsToStart } = jest.requireMock('expo-camera') as {
      setCameraFailsToStart: (fails: boolean) => void;
    };
    setCameraFailsToStart(true);
    try {
      const user = userEvent.setup();
      await renderStage(controller({ kind: 'idle' }));

      expect(screen.getByRole('header', { name: 'The camera could not start' })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Take photo' })).not.toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeEnabled();

      setCameraFailsToStart(false);
      await user.press(screen.getByRole('button', { name: 'Try Again' }));
      expect(await screen.findByRole('button', { name: 'Take photo' })).toBeEnabled();
    } finally {
      setCameraFailsToStart(false);
    }
  });

  test('behind the result the full photo stays, not the small History preview', async () => {
    await renderStage(controller(RESULT));

    expect(screen.getByLabelText('The photo that was checked').props.nativeID).toBe(
      RESULT.imageUri,
    );
  });

  test('an animated library photo stays still behind the result sheet', async () => {
    await renderStage(controller({ ...RESULT, imageUri: 'file:///cache/sample.gif' }));
    expect(screen.getByLabelText('The photo that was checked')).toHaveProp('autoplay', false);
  });

  test('with Reduce Transparency on, the floating controls are solid instead of glass', async () => {
    const glassCount = () =>
      screen.queryAllByTestId('glass', { includeHiddenElements: true }).length;
    await renderStage(controller({ kind: 'uploading', imageUri: 'file:///cache/picked.jpg' }));
    await act(async () => undefined);
    expect(glassCount()).toBeGreaterThan(0);

    const reduce = jest
      .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
      .mockResolvedValue(true);
    try {
      await renderStage(controller({ kind: 'uploading', imageUri: 'file:///cache/picked.jpg' }));
      await act(async () => undefined);
      expect(glassCount()).toBe(0);
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeOnTheScreen();
    } finally {
      reduce.mockRestore();
    }
  });

  test('a shutter that fails says so and sends nothing', async () => {
    takePicture.mockRejectedValueOnce(new Error('camera busy'));
    const scan = controller({ kind: 'idle' });
    const user = userEvent.setup();
    await renderStage(scan);

    await user.press(screen.getByRole('button', { name: 'Take photo' }));

    expect(screen.getByText(/could not be taken/)).toBeOnTheScreen();
    expect(scan.capture).not.toHaveBeenCalled();
  });

  test('an old shutter failure stays silent after leaving Scan and coming back', async () => {
    const { setScreenFocused } = jest.requireMock('expo-router');
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    let rejectCapture!: (reason: Error) => void;
    takePicture.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectCapture = reject;
        }),
    );
    try {
      await renderStage(controller({ kind: 'idle' }));
      await userEvent.setup().press(screen.getByRole('button', { name: 'Take photo' }));
      await act(async () => {
        setScreenFocused(false);
      });
      await act(async () => {
        setScreenFocused(true);
      });
      await act(async () => {
        rejectCapture(new Error('late failure'));
      });
      expect(screen.queryByText(/could not be taken/)).toBeNull();
      expect(announce).not.toHaveBeenCalledWith(expect.stringMatching(/could not be taken/));
    } finally {
      await act(async () => {
        setScreenFocused(true);
      });
      announce.mockRestore();
    }
  });

  test('uploading: the frozen photo, progress and Cancel, and no way to start another photo', async () => {
    const scan = controller({ kind: 'uploading', imageUri: 'file:///cache/picked.jpg' });
    const user = userEvent.setup();
    await renderStage(scan);

    expect(screen.getByRole('image', { name: 'The photo being classified' })).toHaveProp(
      'enforceEarlyResizing',
      true,
    );
    expect(screen.getByText('Classifying…')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Take photo' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Choose Photo' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Cancel' }));

    expect(scan.cancel).toHaveBeenCalledTimes(1);
  });

  test('announces progress and a cancel, and leaves the result to the sheet', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    try {
      const imageUri = 'file:///cache/picked.jpg';
      const { rerender } = await renderStage(controller({ kind: 'uploading', imageUri }));
      expect(announce).toHaveBeenCalledWith('Classifying…');

      const scan = controller({ kind: 'idle' });
      await rerender(
        <Root>
          <ScanStage scan={scan} focused onCapture={scan.capture} />
        </Root>,
      );
      expect(announce).toHaveBeenCalledWith('Scan cancelled.');

      announce.mockClear();
      const done = controller(RESULT);
      await rerender(
        <Root>
          <ScanStage scan={done} focused onCapture={done.capture} />
        </Root>,
      );
      expect(announce).not.toHaveBeenCalled();
    } finally {
      announce.mockRestore();
    }
  });
});

describe('the result sheet', () => {
  test('simulated labels and scores are marked on screen and for VoiceOver', async () => {
    await renderSheet(
      controller({
        kind: 'result',
        imageUri: 'file:///x.jpg',
        response: {
          ...CLASSIFICATION,
          mode: 'mock',
          model_version: 'mock',
          result_type: 'simulated_classification',
        },
      }),
    );
    expect(screen.getByText('Simulated result')).toBeOnTheScreen();
    expect(screen.getByText(/invented examples unrelated to this photo/)).toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: /^Simulated result\. No model ran\. Nevus/ }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('90% simulated score')).toBeOnTheScreen();
    expect(screen.getByLabelText('Simulated score. Melanoma, 2%')).toBeOnTheScreen();
    expect(screen.queryByText('Experimental result')).toBeNull();
    expect(screen.queryByText(/Saved to History on this phone/)).toBeNull();
  });

  test('declines from the mock server also carry a visible and spoken warning', async () => {
    await renderSheet(
      controller({
        kind: 'abstained',
        mode: 'mock',
        imageUri: 'file:///x.jpg',
        outcome: 'classifier_uncertain',
      }),
    );
    expect(screen.getByText('Simulated result. No model ran.')).toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: /^Simulated result\. No model ran\./ }),
    ).toBeOnTheScreen();
  });
  test('result: the category, the score, the disclaimer and every category', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();
    await renderSheet(controller(RESULT, { saveStatus: 'saved' }), onClose);

    expect(screen.getByText('Experimental result')).toBeOnTheScreen();
    expect(screen.getAllByText('Nevus').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('90% model score')).toBeOnTheScreen();
    expect(screen.getByText(/not a diagnosis/i)).toBeOnTheScreen();
    expect(
      screen.getByText(/missed melanomas in phone photos\. No result can rule out disease/),
    ).toBeOnTheScreen();
    expect(screen.getByText('All categories')).toBeOnTheScreen();
    expect(screen.getByLabelText('Melanoma, 2%')).toBeOnTheScreen();
    expect(screen.getByText(/Saved to History on this phone/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Scan Another Photo' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('small positive scores stay distinct from zero visually and in VoiceOver', async () => {
    const class_scores = { ...SCORES, melanoma: 0.003, nevus: 0.917 };
    const response = { ...CLASSIFICATION, class_scores, model_score: class_scores.nevus };
    await renderSheet(controller({ kind: 'result', imageUri: 'file:///x.jpg', response }));
    expect(screen.getByText('<1%')).toBeOnTheScreen();
    expect(screen.getByLabelText('Melanoma, less than 1 percent')).toBeOnTheScreen();
  });

  test('result: a screen reader starts on one summary that says what it is', async () => {
    const focus = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => undefined);
    try {
      await renderSheet(controller(RESULT));
      expect(
        screen.getByLabelText('Experimental result, not a diagnosis. Nevus. 90% model score.'),
      ).toBeOnTheScreen();
      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(focus).toHaveBeenCalledTimes(1);
      // Compared by argument, not by the view object itself: a deep compare of a view never ends.
      expect(focus.mock.calls[0][1]).toBe('focus');
      expect(focus.mock.calls[0][0]).toBeTruthy();
    } finally {
      focus.mockRestore();
    }
  });

  test('result: "Saved to History" is spoken only after the result itself', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
      .mockImplementation(() => undefined);
    try {
      await renderSheet(controller(RESULT, { saveStatus: 'saved' }));
      expect(announce).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Saved to History/), {
        queue: true,
      });
    } finally {
      announce.mockRestore();
    }
  });

  test('result: the score counts up from 0, while screen readers hear the final score', async () => {
    setReducedMotion(false);
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false);
    await renderSheet(controller(RESULT));

    const headline = screen.getByLabelText('90% model score');
    expect(headline).toHaveTextContent(/^0% model score$/);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(headline).toHaveTextContent(/^90% model score$/);
  });

  test('result: one live Reduce Motion setting stops the score reveal even if the initial read is late', async () => {
    setReducedMotion(false);
    const pending = Promise.withResolvers<boolean>();
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(pending.promise);
    await renderSheet(controller(RESULT));
    const headline = screen.getByLabelText('90% model score');
    expect(headline).toHaveTextContent(/^0% model score$/);
    const change = motionListener();
    await act(async () => change(true));
    expect(headline).toHaveTextContent(/^90% model score$/);
    await act(async () => pending.resolve(false));
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(headline).toHaveTextContent(/^90% model score$/);
  });

  test('result: closing is allowed while the save to History is still running', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();
    await renderSheet(controller(RESULT, { saveStatus: 'saving' }), onClose);

    expect(screen.getByText(/Saving to History/)).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Scan Another Photo' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('result: a result without per-category scores simply has no list', async () => {
    const response = { ...CLASSIFICATION, class_scores: null };
    await renderSheet(controller({ kind: 'result', imageUri: 'file:///x.jpg', response }));

    expect(screen.getAllByText('Nevus').length).toBeGreaterThan(0);
    expect(screen.queryByText('All categories')).not.toBeOnTheScreen();
  });

  test('result: says plainly when it could not be saved to History', async () => {
    await renderSheet(controller(RESULT, { saveStatus: 'failed' }));

    expect(screen.getByText('Could not save to History.')).toBeOnTheScreen();
  });

  test.each([
    ['classifier_uncertain', 'Too uncertain to classify', 'No category scored high enough'],
    ['unsupported_image', 'Photo declined', 'Clear couldn’t classify this photo'],
    ['poor_image_quality', 'Not enough visible detail', 'Choose a larger, sharper sample'],
  ] as const)(
    'abstained (%s): shows its title and message and no category',
    async (outcome, title, explanation) => {
      const onChoosePhoto = jest.fn();
      const user = userEvent.setup();
      await renderSheet(
        controller({
          kind: 'abstained',
          mode: 'model',
          imageUri: 'file:///x.jpg',
          outcome,
        }),
        jest.fn(),
        onChoosePhoto,
      );

      expect(screen.getByText(title)).toBeOnTheScreen();
      expect(screen.getByText(new RegExp(explanation))).toBeOnTheScreen();
      expect(screen.getByRole('header', { name: new RegExp(explanation) })).toBeOnTheScreen();
      expect(screen.queryByText('Experimental result')).not.toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Choose Photo' }));
      expect(onChoosePhoto).toHaveBeenCalledTimes(1);
    },
  );

  test('error: shows the message and lets the person try again', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();
    await renderSheet(
      controller({
        kind: 'error',
        imageUri: 'file:///x.jpg',
        message: 'Could not reach the classifier.',
        canOpenSettings: false,
      }),
      onClose,
    );

    expect(screen.getByText('Could not reach the classifier.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Open Settings' })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try Again' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('error: a denied camera offers Open Settings', async () => {
    await renderSheet(
      controller({
        kind: 'error',
        imageUri: null,
        message: 'Camera access is off.',
        canOpenSettings: true,
      }),
    );

    expect(screen.getByRole('button', { name: 'Open Settings' })).toBeOnTheScreen();
  });
});

describe('the camera screen and the sheet together', () => {
  function renderScreen(scan: ScanController, withSheet = false) {
    jest.mocked(useScan).mockReturnValue(scan);
    return render(
      <Root>
        <ScanProvider>
          <ScanScreen />
          {withSheet ? <ResultSheet /> : null}
        </ScanProvider>
      </Root>,
    );
  }

  test('a finished scan opens the sheet once, and not again for the same scan', async () => {
    const { rerender } = await renderScreen(controller({ kind: 'idle' }));
    expect(router.push).not.toHaveBeenCalled();

    const scan = controller(RESULT);
    jest.mocked(useScan).mockReturnValue(scan);
    await rerender(
      <Root>
        <ScanProvider>
          <ScanScreen />
        </ScanProvider>
      </Root>,
    );
    expect(router.push).toHaveBeenCalledWith('/result');

    // The same finished scan, shown again (for example while its save ends): no second sheet.
    await rerender(
      <Root>
        <ScanProvider>
          <ScanScreen />
        </ScanProvider>
      </Root>,
    );
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  test('coming back to the camera while the save still ends does not open the sheet again', async () => {
    const routerMock = jest.requireMock('expo-router') as { useIsFocused: () => boolean };
    const focus = jest.spyOn(routerMock, 'useIsFocused').mockReturnValue(true);
    try {
      const scan = controller(RESULT);
      const view = await renderScreen(scan);
      expect(router.push).toHaveBeenCalledTimes(1);

      // The sheet is up (camera screen not focused), then closes while the result still shows.
      for (const isFocused of [false, true]) {
        focus.mockReturnValue(isFocused);
        await view.rerender(
          <Root>
            <ScanProvider>
              <ScanScreen />
            </ScanProvider>
          </Root>,
        );
      }
      expect(router.push).toHaveBeenCalledTimes(1);
    } finally {
      focus.mockRestore();
    }
  });

  test('leaving the tab during a scan cancels it; leaving it idle does not', async () => {
    const busy = controller({ kind: 'uploading', imageUri: 'file:///x.jpg' });
    const first = await renderScreen(busy);
    await first.unmount();
    expect(busy.cancel).toHaveBeenCalledTimes(1);

    const idle = controller({ kind: 'idle' });
    const second = await renderScreen(idle);
    await second.unmount();
    expect(idle.cancel).not.toHaveBeenCalled();
  });

  test('the sheet starts the scan over however it closes', async () => {
    const scan = controller(RESULT);
    const view = await renderScreen(scan, true);
    expect(scan.reset).not.toHaveBeenCalled();

    await view.unmount();
    expect(scan.reset).toHaveBeenCalledTimes(1);
  });

  test('"Scan Another Photo" closes the sheet', async () => {
    const user = userEvent.setup();
    await renderScreen(controller(RESULT), true);

    await user.press(screen.getByRole('button', { name: 'Scan Another Photo' }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test('"Choose Photo" closes the sheet first, then opens the library once', async () => {
    const declined = controller({
      kind: 'abstained',
      mode: 'model',
      imageUri: 'file:///x.jpg',
      outcome: 'unsupported_image',
    });
    const user = userEvent.setup();
    const { rerender } = await renderScreen(declined, true);

    await user.press(screen.getByRole('button', { name: 'Choose Photo' }));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(declined.pickPhoto).not.toHaveBeenCalled();

    // The sheet is gone and the scan has started over: now the library opens, just once.
    const idle = controller({ kind: 'idle' }, { pickPhoto: declined.pickPhoto });
    jest.mocked(useScan).mockReturnValue(idle);
    await rerender(
      <Root>
        <ScanProvider>
          <ScanScreen />
        </ScanProvider>
      </Root>,
    );
    await rerender(
      <Root>
        <ScanProvider>
          <ScanScreen />
        </ScanProvider>
      </Root>,
    );
    // Not while the sheet is still sliding away (iOS would refuse the library then).
    expect(declined.pickPhoto).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
    expect(declined.pickPhoto).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(declined.pickPhoto).toHaveBeenCalledTimes(1);
  });

  test.each(['before', 'after'])(
    'leaving Scan %s the sheet resets cancels a pending photo picker',
    async (when) => {
      const routerMock = jest.requireMock('expo-router') as { useIsFocused: () => boolean };
      const focus = jest.spyOn(routerMock, 'useIsFocused').mockReturnValue(false);
      try {
        const declined = controller({
          kind: 'abstained',
          mode: 'model',
          imageUri: 'file:///x.jpg',
          outcome: 'unsupported_image',
        });
        const idle = controller({ kind: 'idle' }, { pickPhoto: declined.pickPhoto });
        const view = await renderScreen(declined, true);
        const user = userEvent.setup();
        await user.press(screen.getByRole('button', { name: 'Choose Photo' }));
        const show = async (focused: boolean, scan: ScanController) => {
          focus.mockReturnValue(focused);
          jest.mocked(useScan).mockReturnValue(scan);
          await view.rerender(
            <Root>
              <ScanProvider>
                <ScanScreen />
              </ScanProvider>
            </Root>,
          );
        };
        await show(true, when === 'before' ? declined : idle);
        await show(false, idle);
        await show(true, idle);
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(idle.pickPhoto).not.toHaveBeenCalled();
      } finally {
        focus.mockRestore();
      }
    },
  );

  test('the sheet has a Close button at the top that closes it and starts over', async () => {
    const scan = controller(RESULT);
    jest.mocked(useScan).mockReturnValue(scan);
    const view = await render(
      <Root>
        <ScanProvider>
          <ResultSheet />
        </ScanProvider>
      </Root>,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(router.back).toHaveBeenCalledTimes(1);

    // The sheet leaves the screen, but the photo behind it stays until it has slid away.
    await view.rerender(
      <Root>
        <ScanProvider>{null}</ScanProvider>
      </Root>,
    );
    expect(scan.reset).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect(scan.reset).toHaveBeenCalledTimes(1);
  });

  test('a sheet opened with nothing to show goes straight back', async () => {
    await renderScreen(controller({ kind: 'idle' }), true);

    expect(router.back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Experimental result')).not.toBeOnTheScreen();
  });

  test('an unfocused Scan tab cannot take a photo or open the library', async () => {
    const scan = controller({ kind: 'idle' });
    jest.mocked(useScan).mockReturnValue(scan);
    const routerMock = jest.requireMock('expo-router') as { useIsFocused: () => boolean };
    const focused = jest.spyOn(routerMock, 'useIsFocused').mockReturnValue(false);
    try {
      const user = userEvent.setup();
      await render(
        <Root>
          <ScanProvider>
            <ScanScreen />
          </ScanProvider>
        </Root>,
      );
      expect(screen.getByRole('adjustable')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Take photo' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Choose Photo' })).toBeDisabled();
      await user.press(screen.getByRole('button', { name: 'Take photo' }));
    } finally {
      focused.mockRestore();
    }

    expect(scan.capture).not.toHaveBeenCalled();
    expect(takePicture).not.toHaveBeenCalled();
    expect(deleteCachedFile).not.toHaveBeenCalled();
  });
});
