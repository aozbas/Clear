import AboutScreen from '@/app/(tabs)/(about)/index';
import TabsLayout from '@/app/(tabs)/_layout';
import AcknowledgementsScreen from '@/app/(tabs)/(about)/acknowledgements';
import AcknowledgementScreen from '@/app/(tabs)/(about)/acknowledgements/[id]';
import ModelScreen from '@/app/(tabs)/(about)/model';
import PrivacyScreen from '@/app/(tabs)/(about)/privacy';
import HistoryScreen from '@/app/(tabs)/(history)/index';
import ResultScreen from '@/app/(tabs)/(history)/item/[id]';
import WelcomeSheet from '@/app/welcome';
import { ActionButton } from '@/components/action-button';
import { useFirstRunNotice } from '@/hooks/use-first-run-notice';
import { history } from '@/lib/history-storage';
import { formatWhen } from '@/lib/labels';
import { acceptWelcome, hasAcceptedWelcome, welcomeSession } from '@/lib/welcome';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  userEvent,
  waitFor,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import { AccessibilityInfo, Alert, AppState } from 'react-native';
import { SCORES, type createMemoryHistory } from './fixtures';

const { refocusScreens } = jest.requireMock('expo-router') as { refocusScreens: () => void };

jest.mock('@/lib/history-storage', () => require('./fixtures').createMemoryHistory());
jest.mock('expo-router/native-tabs', () => {
  const { View, Text } = require('react-native');
  const Trigger = Object.assign(
    ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    {
      Icon: () => null,
      Label: Text,
    },
  );
  return {
    NativeTabs: Object.assign(
      ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
      { Trigger },
    ),
  };
});

jest.mock('@/lib/config', () => ({
  apiHost: () => '192.168.1.42:8000',
  API_BASE_URL: 'http://192.168.1.42:8000',
}));

// The first render can spend several seconds loading React Native with a cold Jest cache.
jest.setTimeout(30_000);
jest.useFakeTimers();

const historyState = (
  jest.requireMock('@/lib/history-storage') as ReturnType<typeof createMemoryHistory>
).state;

function saveResult(label = 'nevus', score = 0.9, classScores: unknown = SCORES) {
  return history.save({
    previewUri: 'file:///cache/preview.jpg',
    label,
    score,
    modelVersion: 'test-model',
    classScores: classScores as never,
  });
}

function delayNextList() {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof history.list>>>();
  jest.spyOn(history, 'list').mockReturnValueOnce(pending.promise);
  return pending;
}

beforeEach(async () => {
  welcomeSession.accepted = false;
  jest.clearAllMocks();
  await history.clear();
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('History tab', () => {
  test('opens saved results as links and exposes a Delete accessibility action', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);

    const result = await screen.findByRole('link', { name: /^Nevus, 90% model score,/ });
    expect(screen.getByRole('button', { name: 'Select' })).toBeEnabled();
    expect(result).toHaveProp('accessibilityActions', [{ name: 'delete', label: 'Delete result' }]);
    await fireEvent(result, 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });

    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe('Delete this result?');
    expect(buttons?.map((button) => button.style)).toEqual(['cancel', 'destructive']);
    expect((await history.list()).length).toBe(1);
    await act(async () => {
      await buttons?.[1].onPress?.();
    });
    expect(await screen.findByRole('header', { name: 'No Saved Results' })).toBeOnTheScreen();
    expect(screen.queryByRole('link', { name: /^Nevus, 90% model score,/ })).toBeNull();
  });

  test('a tap opens the result, but a long press (which opens the menu) does not', async () => {
    const user = userEvent.setup();
    const saved = await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    const result = await screen.findByRole('link', { name: /^Nevus, 90% model score,/ });

    await user.longPress(result, { duration: 600 });
    expect(router.navigate).not.toHaveBeenCalled();

    await user.press(result);
    expect(router.navigate).toHaveBeenCalledWith(`/item/${saved.id}`);
  });

  test('with nothing saved it says so', async () => {
    await render(<HistoryScreen />);

    expect(await screen.findByText('No Saved Results')).toBeOnTheScreen();
  });

  test('lists saved results, newest first, with their model scores', async () => {
    await saveResult('melanoma', 0.5, null);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);

    const rows = await screen.findAllByRole('link', { name: /model score/ });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAccessibleName(/^Nevus, 90% model score/);
    expect(rows[1]).toHaveAccessibleName(/^Melanoma, 50% model score/);
  });

  test('missing previews are identified on the History link and its selection checkbox', async () => {
    const saved = await saveResult();
    await render(<HistoryScreen />);
    const thumbnail = await screen.findByTestId(saved.imageUri);
    await fireEvent(thumbnail, 'error');
    const description = /^Nevus, 90% model score,.*Preview unavailable/;
    expect(screen.getByRole('link', { name: description })).toBeOnTheScreen();
    expect(screen.queryByTestId(saved.imageUri)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('checkbox', { name: description })).toBeOnTheScreen();
    expect((await history.list()).length).toBe(1);
  });

  test('the Delete menu removes one result and its image only after confirmation', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await saveResult('melanoma', 0.5, null);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    await screen.findAllByRole('link', { name: /model score/ });

    await user.press(screen.getAllByRole('button', { name: 'Menu: Delete' })[0]);

    expect(alert.mock.calls[0][0]).toBe('Delete this result?');
    await act(async () => {
      alert.mock.calls[0][2]?.[0].onPress?.();
    });
    expect((await history.list()).length).toBe(2);
    expect(historyState.images.size).toBe(2);
    await user.press(screen.getAllByRole('button', { name: 'Menu: Delete' })[0]);
    await act(async () => {
      await alert.mock.calls[1][2]?.[1].onPress?.();
    });
    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /model score/ })).toHaveLength(1),
    );
    expect(screen.getByRole('link', { name: /^Melanoma/ })).toBeOnTheScreen();
    expect(historyState.images.size).toBe(1);
  });

  test('with nothing saved there is no Select button', async () => {
    await render(<HistoryScreen />);
    await screen.findByText('No Saved Results');

    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeOnTheScreen();
  });

  test('Select shows circles; ticking two and confirming Delete removes just those', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await saveResult('melanoma', 0.5, null);
    await saveResult('basal_cell_carcinoma', 0.7, null);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    await screen.findAllByRole('link', { name: /model score/ });

    await user.press(screen.getByRole('button', { name: 'Select' }));
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(boxes[0]).toHaveAccessibleName(/^Nevus, 90% model score,/);
    expect(screen.queryByRole('button', { name: 'Menu: Delete' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();

    await user.press(boxes[0]);
    await user.press(boxes[1]);
    expect(screen.getByRole('header', { name: '2 Selected' })).toBeOnTheScreen();
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    await user.press(screen.getByRole('button', { name: 'Delete (2)' }));

    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe('Delete 2 results?');
    expect(buttons?.map((button) => button.text)).toEqual(['Cancel', 'Delete']);
    await act(async () => {
      await buttons?.[1].onPress?.();
    });

    await waitFor(() =>
      expect(screen.getAllByRole('link', { name: /model score/ })).toHaveLength(1),
    );
    expect(screen.getByRole('link', { name: /^Melanoma/ })).toBeOnTheScreen();
    expect(historyState.images.size).toBe(1);
    expect(screen.getByRole('button', { name: 'Select' })).toBeOnTheScreen();
  });

  test('cancelling the Delete question keeps everything, still selected', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    await screen.findAllByRole('link', { name: /model score/ });

    await user.press(screen.getByRole('button', { name: 'Select' }));
    await user.press(screen.getAllByRole('checkbox')[0]);
    await user.press(screen.getAllByRole('checkbox')[0]); // a second tap unticks
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    await user.press(screen.getAllByRole('checkbox')[0]);
    await user.press(screen.getByRole('button', { name: 'Delete (1)' }));
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe('Delete 1 result?');
    await act(async () => {
      buttons?.[0].onPress?.();
    });

    expect((await history.list()).length).toBe(1);
    expect(screen.getByRole('checkbox', { checked: true })).toBeOnTheScreen();
  });

  test('a failed selection deletion can retry the same preview with an empty list', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const saved = await saveResult();
    historyState.stuck.add(`${saved.id}.jpg`);
    await render(<HistoryScreen />);
    await user.press(await screen.findByRole('button', { name: 'Select' }));
    await user.press(screen.getByRole('button', { name: 'Select All' }));
    await user.press(screen.getByRole('button', { name: 'Delete (1)' }));
    await act(async () => {
      await alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(await screen.findByText('No Saved Results')).toBeOnTheScreen();
    expect(historyState.images.size).toBe(1);
    historyState.stuck.clear();
    const retry = alert.mock.calls[1][2]?.find((button) => button.text === 'Try Again');
    await act(async () => {
      await retry?.onPress?.();
    });
    expect(historyState.images.size).toBe(0);
  });

  test('Select All and Deselect All, and Done brings back the normal rows', async () => {
    const user = userEvent.setup();
    await saveResult('melanoma', 0.5, null);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    await screen.findAllByRole('link', { name: /model score/ });

    await user.press(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('header', { name: 'Select Results' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Select All' }));
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    expect(screen.getByRole('header', { name: '2 Selected' })).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Deselect All' }));
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);

    await user.press(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'Menu: Delete' })).toHaveLength(2);
    expect(screen.getByRole('header', { name: 'History' })).toBeOnTheScreen();
  });

  test('results deleted elsewhere drop out of the selection, and an empty list ends Select', async () => {
    const user = userEvent.setup();
    await saveResult('melanoma', 0.5, null);
    await saveResult('nevus', 0.9);
    await render(<HistoryScreen />);
    await screen.findAllByRole('link', { name: /model score/ });
    await user.press(screen.getByRole('button', { name: 'Select' }));
    await user.press(screen.getByRole('button', { name: 'Select All' }));

    // About > Delete All, then back to History.
    await act(async () => {
      await history.clear();
    });
    await act(async () => {
      refocusScreens();
    });

    expect(await screen.findByText('No Saved Results')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeOnTheScreen();
  });

  test('Delete All hides selected rows before the next read and ignores an earlier one', async () => {
    const saved = await saveResult();
    await render(<HistoryScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Select All' }));
    expect(screen.getByRole('checkbox', { checked: true })).toBeOnTheScreen();

    const old = delayNextList();
    await act(async () => refocusScreens());
    const fresh = delayNextList();
    await act(async () => history.clear());
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete|Done/ })).toBeNull();
    expect(screen.getByRole('header', { name: 'History' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Loading History')).toBeOnTheScreen();
    await act(async () => fresh.resolve([]));
    await act(async () => old.resolve([saved]));
    expect(screen.getByText('No Saved Results')).toBeOnTheScreen();
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('a read from a previous visit cannot replace a failed refresh', async () => {
    const saved = await saveResult();
    const old = delayNextList();
    await render(<HistoryScreen />);
    jest.spyOn(history, 'list').mockRejectedValueOnce(new Error('unreadable'));
    await act(async () => refocusScreens());
    await act(async () => old.resolve([saved]));
    expect(screen.getByText('Could Not Load History')).toBeOnTheScreen();
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('a late error cannot replace a newer read during the same visit', async () => {
    const subscription = jest.spyOn(AppState, 'addEventListener');
    const old = delayNextList();
    await render(<HistoryScreen />);
    const onChange = subscription.mock.calls.find(([event]) => event === 'change')![1];
    await act(async () => onChange('active'));
    expect(screen.getByText('No Saved Results')).toBeOnTheScreen();
    await act(async () => old.reject(new Error('previous read failed')));
    expect(screen.getByText('No Saved Results')).toBeOnTheScreen();
  });

  test('reloads at every midnight while shown, so "Yesterday" moves on with the day', async () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 19, 23, 59) });
    try {
      const list = jest.spyOn(history, 'list');
      await render(<HistoryScreen />);
      const loads = list.mock.calls.length;

      await act(async () => {
        jest.advanceTimersByTime(2 * 60 * 1000);
      });
      expect(list).toHaveBeenCalledTimes(loads + 1);

      await act(async () => {
        jest.advanceTimersByTime(24 * 60 * 60 * 1000);
      });
      expect(list).toHaveBeenCalledTimes(loads + 2);
    } finally {
      jest.useFakeTimers(); // the suite's own fake timers, at the real time again
    }
  });

  test('if the saved results cannot be read it says so and Try again works', async () => {
    const user = userEvent.setup();
    jest.spyOn(history, 'list').mockRejectedValueOnce(new Error('unreadable'));
    await render(<HistoryScreen />);

    expect(await screen.findByText('Could Not Load History')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try Again' }));

    expect(await screen.findByText('No Saved Results')).toBeOnTheScreen();
    expect(screen.getByTestId('content-unavailable')).toBeOnTheScreen();
  });

  test('before iOS 17, the empty and error screens are plain text, and Try Again still works', async () => {
    const { Platform } = jest.requireActual('react-native') as typeof import('react-native');
    const version = Platform.Version;
    Object.defineProperty(Platform, 'Version', {
      value: '16.4',
      writable: true,
      configurable: true,
    });
    try {
      const user = userEvent.setup();
      jest.spyOn(history, 'list').mockRejectedValueOnce(new Error('unreadable'));
      await render(<HistoryScreen />);

      expect(
        await screen.findByRole('header', { name: 'Could Not Load History' }),
      ).toBeOnTheScreen();
      expect(screen.queryByTestId('content-unavailable')).not.toBeOnTheScreen();
      await user.press(screen.getByRole('button', { name: 'Try Again' }));

      expect(await screen.findByRole('header', { name: 'No Saved Results' })).toBeOnTheScreen();
      expect(screen.getByText(/kept here, on this phone/)).toBeOnTheScreen();
      expect(screen.queryByTestId('content-unavailable')).not.toBeOnTheScreen();
    } finally {
      Object.defineProperty(Platform, 'Version', {
        value: version,
        writable: true,
        configurable: true,
      });
    }
  });
});

describe('a saved result', () => {
  async function open(id: string) {
    const { setLocalSearchParams } = jest.requireMock('expo-router') as {
      setLocalSearchParams: (params: Record<string, string>) => void;
    };
    setLocalSearchParams({ id });
    return render(<ResultScreen />);
  }

  test('shows the category, the score, the disclaimer, every category score and the date', async () => {
    const saved = await saveResult('nevus', 0.9);
    await open(saved.id);

    expect(await screen.findByText('90% model score')).toBeOnTheScreen();
    expect(screen.getByRole('image', { name: 'The saved preview' })).toBeOnTheScreen();
    expect(screen.getByText(/not a diagnosis/i)).toBeOnTheScreen();
    expect(
      screen.getByText(/missed melanomas in phone photos\. No result can rule out disease/),
    ).toBeOnTheScreen();
    expect(screen.getByText('All categories')).toBeOnTheScreen();
    expect(screen.getByLabelText('Melanoma, 2%')).toBeOnTheScreen();
    expect(screen.getByText(formatWhen(saved.createdAt))).toBeOnTheScreen();
    // History hides internal model identifiers.
    expect(screen.queryByText(/test-model/)).not.toBeOnTheScreen();
  });

  test('a result saved without scores has no category list', async () => {
    const saved = await saveResult('melanoma', 0.5, null);
    await open(saved.id);

    expect(await screen.findByText('50% model score')).toBeOnTheScreen();
    expect(screen.queryByText('All categories')).not.toBeOnTheScreen();
  });

  test('an unavailable preview leaves the saved score readable and removes the image label', async () => {
    const saved = await saveResult();
    await open(saved.id);
    const image = await screen.findByRole('image', { name: 'The saved preview' });
    await fireEvent(image, 'error');
    expect(screen.getByText('Preview unavailable')).toBeOnTheScreen();
    expect(screen.queryByLabelText('The saved preview')).toBeNull();
    expect(screen.getByText('90% model score')).toBeOnTheScreen();
    expect(screen.getByText('All categories')).toBeOnTheScreen();
  });

  test('a saved near-limit score is read in words in History and its detail', async () => {
    const saved = await saveResult('nevus', 0.999, null);
    const list = await render(<HistoryScreen />);
    expect(
      await screen.findByRole('link', { name: /more than 99 percent model score/ }),
    ).toBeOnTheScreen();
    await list.unmount();
    await open(saved.id);
    expect(await screen.findByText('>99% model score')).toHaveAccessibleName(
      'more than 99 percent model score',
    );
  });

  test('older results stay readable without claiming a real model produced them', async () => {
    const saved = await saveResult();
    const [old] = JSON.parse(historyState.index!);
    expect(old.mode).toBe('model');
    delete old.mode;
    historyState.index = JSON.stringify([old]);
    const list = await render(<HistoryScreen />);
    expect(await screen.findByRole('link', { name: /source unverified/i })).toBeOnTheScreen();
    await list.unmount();
    await open(saved.id);
    expect(await screen.findByText(/may be a simulated example/)).toBeOnTheScreen();
    expect(screen.queryByText('90% model score')).toBeNull();
    expect(JSON.parse(historyState.index!)[0].mode).toBeUndefined();
  });

  test('read errors can be retried without treating the entry as deleted', async () => {
    const saved = await saveResult();
    jest.spyOn(history, 'get').mockRejectedValueOnce(new Error('unreadable'));
    await open(saved.id);
    expect(await screen.findByText('Could not read this result')).toBeOnTheScreen();
    expect(screen.queryByText('This result is gone')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByText('90% model score')).toBeOnTheScreen();
  });

  test('a late read started before Delete All cannot display a removed result', async () => {
    const saved = await saveResult();
    let finish!: () => void;
    jest.spyOn(history, 'get').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(saved);
        }),
    );
    await open(saved.id);
    await act(async () => {
      await history.clear();
      finish();
    });
    expect(await screen.findByText('This result is gone')).toBeOnTheScreen();
    expect(screen.queryByText('90% model score')).toBeNull();
  });

  test('a result that no longer exists says so instead of crashing', async () => {
    await open('gone');

    expect(await screen.findByText('This result is gone')).toBeOnTheScreen();
  });

  test('a result deleted elsewhere shows as gone when its page is shown again', async () => {
    const saved = await saveResult('nevus', 0.9);
    await open(saved.id);
    expect(await screen.findByText('90% model score')).toBeOnTheScreen();

    await act(async () => {
      await history.clear();
    });
    await act(async () => {
      refocusScreens();
    });

    expect(await screen.findByText('This result is gone')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Result' })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Nevus' })).toBeNull();
  });

  test('Delete All removes an open preview and score before the replacement read finishes', async () => {
    const saved = await saveResult();
    await open(saved.id);
    expect(await screen.findByLabelText('The saved preview')).toBeOnTheScreen();
    const read = Promise.withResolvers<null>();
    jest.spyOn(history, 'get').mockReturnValueOnce(read.promise);
    await act(async () => history.clear());
    expect(screen.queryByLabelText('The saved preview')).toBeNull();
    expect(screen.queryByText('90% model score')).toBeNull();
    expect(screen.getByLabelText('Loading saved result')).toBeOnTheScreen();
    await act(async () => read.resolve(null));
    expect(screen.getByText('This result is gone')).toBeOnTheScreen();
  });

  test('a partial delete hides the result and can retry just its remaining preview', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const saved = await saveResult();
    const file = saved.id + '.jpg';
    historyState.stuck.add(file);
    await open(saved.id);
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete this result' }));
    await act(async () => {
      await alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(await screen.findByText('This result is gone')).toBeOnTheScreen();
    expect(screen.queryByLabelText('The saved preview')).toBeNull();
    expect(historyState.images.has(file)).toBe(true);
    expect(alert.mock.calls[1][1]).toMatch(/previews in About/);
    historyState.stuck.clear();
    await act(async () => {
      await alert.mock.calls[1][2]?.[1].onPress?.();
    });
    expect(historyState.images.has(file)).toBe(false);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  test('a Delete that finishes after the page has closed does not move anyone', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const saved = await saveResult();
    const view = await open(saved.id);
    let finishDeleting = () => {};
    const remove = jest
      .spyOn(history, 'remove')
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishDeleting = resolve)));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete this result' }));
    await act(async () => {
      alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(remove).toHaveBeenCalledWith(saved.id);

    // The page closes (for example, the tab's stack is reset) before the delete finishes.
    await view.unmount();
    await act(async () => finishDeleting());

    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  test('a Delete that finishes after the person moved on does not drag them back', async () => {
    const routerMock = jest.requireMock('expo-router') as { useIsFocused: () => boolean };
    const focus = jest.spyOn(routerMock, 'useIsFocused').mockReturnValue(true);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      const saved = await saveResult();
      const view = await open(saved.id);
      await fireEvent.press(await screen.findByRole('button', { name: 'Delete this result' }));

      // They switch tabs before the delete finishes.
      focus.mockReturnValue(false);
      await view.rerender(<ResultScreen />);
      await act(async () => {
        alert.mock.calls[0][2]?.[1].onPress?.();
      });

      await waitFor(async () => expect(await history.get(saved.id)).toBeNull());
      expect(router.back).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
    } finally {
      focus.mockRestore();
    }
  });

  test('a page opened directly still lands on History after Delete', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    const saved = await saveResult();
    await open(saved.id);

    await fireEvent.press(await screen.findByRole('button', { name: 'Delete this result' }));
    await act(async () => {
      alert.mock.calls[0][2]?.[1].onPress?.();
    });

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/(history)'));
    expect(router.back).not.toHaveBeenCalled();
  });

  test('Delete asks first, and confirming removes it and goes back', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const saved = await saveResult();
    await open(saved.id);

    await user.press(await screen.findByRole('button', { name: 'Delete this result' }));
    const [, , buttons] = alert.mock.calls[0];
    expect(buttons?.map((button) => button.text)).toEqual(['Cancel', 'Delete']);
    expect(await history.get(saved.id)).not.toBeNull();

    await act(async () => {
      buttons?.[1].onPress?.();
    });

    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(await history.get(saved.id)).toBeNull();
    expect(historyState.images.size).toBe(0);
  });

  test('cancelling the Delete question keeps the result', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const saved = await saveResult();
    await open(saved.id);

    await user.press(await screen.findByRole('button', { name: 'Delete this result' }));
    const [, , buttons] = alert.mock.calls[0];
    await act(async () => {
      buttons?.[0].onPress?.();
    });

    expect(await history.get(saved.id)).not.toBeNull();
    expect(router.back).not.toHaveBeenCalled();
  });
});

describe('About tab', () => {
  test('leads with what the app is not, as a heading VoiceOver can find', async () => {
    await render(<AboutScreen />);

    expect(await screen.findByRole('header', { name: 'Not a Medical Device' })).toBeOnTheScreen();
    expect(screen.getByText(/cannot diagnose\s+disease/)).toBeOnTheScreen();
  });

  test('rows open the photo, model and acknowledgements pages', async () => {
    await render(<AboutScreen />);

    for (const [name, path] of [
      ['What Happens to a Photo', '/privacy'],
      ['About the Model', '/model'],
      ['Acknowledgements', '/acknowledgements'],
    ]) {
      await fireEvent.press(await screen.findByRole('button', { name }));
      expect(router.push).toHaveBeenLastCalledWith(path);
    }
  });

  test('the photo page names where photos go and that the server keeps nothing', async () => {
    await render(<PrivacyScreen />);

    expect(screen.getByText(/192\.168\.1\.42:8000/)).toBeOnTheScreen();
    expect(screen.getByText(/does not save the photo/)).toBeOnTheScreen();
    expect(screen.getByText(/automatically saves each model result/)).toBeOnTheScreen();
    expect(screen.getByText(/connection is unencrypted/)).toBeOnTheScreen();
  });

  test('the model page gives its strengths, its limits, and what the score is not', async () => {
    await render(<ModelScreen />);

    expect(screen.getByText(/368 MB.*16.4 MB.*39 ms.*351.6 MB.*180 ms/)).toBeOnTheScreen();
    expect(
      screen.getByText(/^Clear is an educational project\. It can miss melanoma\./),
    ).toBeOnTheScreen();
    expect(screen.getByText(/not the chance of disease/)).toBeOnTheScreen();
    expect(
      screen.getByText(
        /^In a small study, the model missed all 8 melanomas.*labeled 5.*no answer for 3/,
      ),
    ).toBeOnTheScreen();
    expect(
      screen.getByText(/51 spots.*11 received.*11 received.*29 got no answer/),
    ).toBeOnTheScreen();
    expect(screen.getByText(/1,766 of 2,607.*80.2%.*48 of 111.*25 of 239/)).toBeOnTheScreen();
    expect(screen.getByText(/Macro-F1.*misses.*0.568.*0.595.*0.345/)).toBeOnTheScreen();
    expect(screen.getByText(/97.9%.*12 of 27.*0 of 1,701/)).toBeOnTheScreen();
    expect(screen.getByText(/replacement matched 17 of 51.*0 of 8.*failed/)).toBeOnTheScreen();
    expect(screen.getByText(/Related photos crossed/)).toBeOnTheScreen();
    expect(
      screen.getByText(
        /^An offline test applied Clear’s display rules.*MCR-SL.*220 spots on 59 people/,
      ),
    ).toBeOnTheScreen();
  });

  test('Delete All cannot run twice while storage is clearing', async () => {
    let finish!: () => void;
    jest.spyOn(history, 'clear').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await render(<AboutScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete All Saved Results' }));
    await act(async () => {
      alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(screen.getByText('Deleting…')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Delete All Saved Results' })).toBeNull();
    await act(async () => {
      finish();
    });
    expect(await screen.findByRole('button', { name: 'Delete All Saved Results' })).toBeEnabled();
  });

  test('Delete All still removes orphan previews with an empty index', async () => {
    historyState.images.add('orphan.jpg');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await render(<AboutScreen />);

    expect(await screen.findByRole('header', { name: 'On This Phone' })).toBeOnTheScreen();
    expect(await screen.findByText('0')).toBeOnTheScreen();
    expect(screen.getByText('Saved Results')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete All Saved Results' }));
    await act(async () => {
      alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(historyState.images.size).toBe(0);
  });

  test('a late count from before Delete All cannot replace the updated count', async () => {
    const saved = await saveResult();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const old = delayNextList();
    await render(<AboutScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete All Saved Results' }));
    await act(async () => {
      await alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(await screen.findByText('0')).toBeOnTheScreen();
    await act(async () => old.resolve([saved]));
    expect(screen.getByText('0')).toBeOnTheScreen();
  });

  test('a late read error from a previous visit cannot replace the current count', async () => {
    await saveResult();
    const old = delayNextList();
    await render(<AboutScreen />);
    await act(async () => refocusScreens());
    expect(await screen.findByText('1')).toBeOnTheScreen();
    await act(async () => old.reject(new Error('previous read failed')));
    expect(screen.getByText('1')).toBeOnTheScreen();
  });

  test('if the saved list cannot be read, Delete All stays available to clear it', async () => {
    jest.spyOn(history, 'list').mockRejectedValue(new Error('unreadable'));
    await render(<AboutScreen />);

    expect(await screen.findByText('Unknown')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete All Saved Results' })).toBeEnabled();
  });

  test('Delete All refreshes the count and explains how to retry a failed preview deletion', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await saveResult();
    jest.spyOn(history, 'clear').mockImplementationOnce(async () => {
      historyState.index = null;
      throw new Error('preview folder is busy');
    });
    await render(<AboutScreen />);
    expect(await screen.findByText('1')).toBeOnTheScreen();

    const clear = screen.getByRole('button', { name: 'Delete All Saved Results' });
    await fireEvent.press(clear);
    await act(async () => {
      await alert.mock.calls[0][2]?.[1].onPress?.();
    });
    expect(await screen.findByText('0')).toBeOnTheScreen();
    expect(historyState.images.size).toBe(1);
    expect(alert).toHaveBeenLastCalledWith(
      'Could not delete',
      expect.stringMatching(/previews.*Delete All Saved Results/),
    );

    await fireEvent.press(clear);
    await act(async () => {
      await alert.mock.calls[2][2]?.[1].onPress?.();
    });
    expect(historyState.images.size).toBe(0);
  });

  test('Delete All asks first, and confirming clears everything', async () => {
    const user = userEvent.setup();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    await saveResult();
    await saveResult('melanoma', 0.5, null);
    await render(<AboutScreen />);
    expect(await screen.findByText('2')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Delete All Saved Results' }));
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe('Delete all saved results?');
    await act(async () => {
      buttons?.[1].onPress?.();
    });

    expect(await screen.findByText('0')).toBeOnTheScreen();
    expect(await history.list()).toEqual([]);
    expect(historyState.images.size).toBe(0);
    expect(announce).toHaveBeenCalledWith('All saved results deleted.');
  });
});

describe('Acknowledgements', () => {
  const { setLocalSearchParams: setParams } = jest.requireMock('expo-router') as {
    setLocalSearchParams: (params: Record<string, string>) => void;
  };

  test('lists every credit as one row in native groups, and a row opens its page', async () => {
    await render(<AcknowledgementsScreen />);

    for (const group of ['Models', 'Photos used for training and testing', 'Software']) {
      expect(screen.getByRole('header', { name: group })).toBeOnTheScreen();
    }
    for (const name of [
      'DermLIP',
      'CLIP',
      'EfficientNet-B0',
      'MedSigLIP',
      'PAD-UFES-20',
      'SCIN',
      'Open Images',
      'MRA-MIDAS',
      'MCR-SL',
      'Derm7pt',
      'MILK10k',
      'Fitzpatrick17k',
      'FastAPI',
    ]) {
      expect(screen.getByRole('button', { name })).toBeOnTheScreen();
    }
    // Rows show only the name, like Settings; the details live on the next page.
    expect(screen.queryByText(/License/)).not.toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'DermLIP' }));
    expect(router.push).toHaveBeenCalledWith('/acknowledgements/dermlip');
  });

  test('a credit page is plain text: who, what it was used for, and its license if recorded', async () => {
    setParams({ id: 'dermlip' });
    await render(<AcknowledgementScreen />);
    expect(screen.getByText('Siyuan Yan and colleagues, Monash University')).toBeOnTheScreen();
    expect(
      screen.getByText(/maintainer specifies CC BY-NC 4.0.*CC BY-NC-ND 4.0/),
    ).toBeOnTheScreen();

    setParams({ id: 'pad-ufes-20' });
    await render(<AcknowledgementScreen />);
    expect(screen.getByText('Clinic photos of skin spots.')).toBeOnTheScreen();
    expect(screen.getByText('License: CC BY 4.0')).toBeOnTheScreen();

    setParams({ id: 'mcr-sl' });
    await render(<AcknowledgementScreen />);
    expect(screen.getByText(/Zenodo v2, doi:10\.5281\/zenodo\.17306338/)).toBeOnTheScreen();
    expect(screen.getByText('License: CC BY (version unspecified)')).toBeOnTheScreen();

    setParams({ id: 'efficientnet-b0' });
    await render(<AcknowledgementScreen />);
    expect(screen.getByText(/ImageNet-1K V1/)).toBeOnTheScreen();
    expect(screen.queryByText(/License/)).not.toBeOnTheScreen();
  });

  test('an unknown credit says so instead of a blank page', async () => {
    setParams({ id: 'nope' });
    await render(<AcknowledgementScreen />);
    expect(screen.getByText('This acknowledgement could not be found.')).toBeOnTheScreen();
  });
});

describe('native buttons', () => {
  test('a disabled button is off for touch and VoiceOver, an enabled one works', async () => {
    const onPress = jest.fn();
    await render(
      <>
        <ActionButton label="Off" disabled onPress={onPress} />
        <ActionButton label="On" onPress={onPress} />
      </>,
    );

    expect(screen.getByRole('button', { name: 'Off' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Off' }));
    expect(onPress).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'On' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('first launch notice', () => {
  test('a delayed first read cannot mount Scan before acceptance', async () => {
    let finish!: (value: string | null) => void;
    jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await render(<TabsLayout />);
    expect(screen.queryByText('Scan')).toBeNull();
    await act(async () => {
      finish(null);
    });
    expect(router.push).toHaveBeenCalledWith('/welcome');
    expect(screen.queryByText('Scan')).toBeNull();
    await acceptWelcome();
    await act(async () => refocusScreens());
    expect(await screen.findByText('Scan')).toBeOnTheScreen();
  });

  test('a failed first read keeps Scan unmounted and opens the notice', async () => {
    await jest.mocked(AsyncStorage.getItem).withImplementation(
      async () => {
        throw new Error('unreadable');
      },
      async () => {
        await render(<TabsLayout />);
        await waitFor(() => expect(router.push).toHaveBeenCalledWith('/welcome'));
        expect(screen.queryByText('Scan')).toBeNull();
        await acceptWelcome();
        await act(async () => refocusScreens());
        expect(await screen.findByText('Scan')).toBeOnTheScreen();
        expect(router.push).toHaveBeenCalledTimes(1);
      },
    );
  });

  test('if the notice cannot be saved, acceptance lasts for this session only', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('full'));
    await acceptWelcome();
    expect(await hasAcceptedWelcome()).toBe(true);
    welcomeSession.accepted = false;
    expect(await hasAcceptedWelcome()).toBe(false);
  });

  test('shows what the app does, then the notice', async () => {
    await render(<WelcomeSheet />);

    expect(screen.getByRole('header', { name: 'Welcome to Clear' })).toBeOnTheScreen();
    for (const title of ['Scan a Sample', 'Where Your Photo Goes', 'History on This Phone']) {
      // Each row is read by VoiceOver as one item: its title, then its line of text.
      expect(screen.getByLabelText(new RegExp(`^${title}\\. \\S`))).toBeOnTheScreen();
    }
    expect(screen.getByRole('header', { name: 'Not a medical device' })).toBeOnTheScreen();
    expect(screen.getByText(/cannot diagnose or rule out/)).toBeOnTheScreen();
    expect(
      screen.getByLabelText(
        /Take or choose a non-sensitive sample photo.*automatically sends a copy/,
      ),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText(/removes location data before sending/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/automatically saves model results/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/connection is unencrypted/)).toBeOnTheScreen();
  });

  test('rows are single VoiceOver items, the notice comes before the button, and it scrolls', async () => {
    await render(<WelcomeSheet />);

    expect(screen.getByLabelText(/^Scan a Sample\./)).toHaveProp('accessible', true);
    const tree = JSON.stringify(screen.toJSON());
    expect(tree.indexOf('Not a medical device')).toBeGreaterThan(tree.indexOf('Welcome to Clear'));
    expect(tree.indexOf('Acknowledge')).toBeGreaterThan(tree.indexOf('Not a medical device'));
    const page = screen.toJSON() as { type: string; props: { scrollEnabled?: boolean } };
    expect(page.type).toBe('RCTScrollView');
    expect(page.props.scrollEnabled).not.toBe(false);
    // Grows with Larger Text like iOS's large titles, not 3.5 times over.
    expect(screen.getByRole('header', { name: 'Welcome to Clear' })).toHaveProp(
      'dynamicTypeRamp',
      'largeTitle',
    );
  });

  test('accepting it is remembered and closes the sheet', async () => {
    const user = userEvent.setup();
    await render(<WelcomeSheet />);

    await user.press(screen.getByRole('button', { name: 'Acknowledge' }));

    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(await hasAcceptedWelcome()).toBe(true);
    expect(await AsyncStorage.getItem('clear.welcome.v3')).toBe('accepted');
  });

  test('it closes only after the acceptance is saved, and saves it once', async () => {
    const pending = Promise.withResolvers<void>();
    const setItem = jest.spyOn(AsyncStorage, 'setItem').mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    await render(<WelcomeSheet />);

    const button = screen.getByRole('button', { name: 'Acknowledge' });
    await user.press(button);
    expect(button).toBeDisabled();
    expect(router.back).not.toHaveBeenCalled();

    await act(async () => pending.resolve());

    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('clear.welcome.v3', 'accepted');
  });

  test('a double tap closes it only once', async () => {
    const pending = Promise.withResolvers<void>();
    const setItem = jest.spyOn(AsyncStorage, 'setItem').mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    await render(<WelcomeSheet />);
    const button = screen.getByRole('button', { name: 'Acknowledge' });

    // Both taps land before the first save ends.
    await act(async () => {
      await user.press(button);
      await user.press(button);
    });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    await act(async () => pending.resolve());
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  });

  test('opened with nothing behind it, accepting goes to the app', async () => {
    jest.mocked(router.canGoBack).mockReturnValueOnce(false);
    await render(<WelcomeSheet />);

    await fireEvent.press(screen.getByRole('button', { name: 'Acknowledge' }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(router.back).not.toHaveBeenCalled();
  });

  test('an acceptance of the old notice shows the new page once more', async () => {
    await AsyncStorage.setItem('clear.welcome.v2', 'accepted');

    expect(await hasAcceptedWelcome()).toBe(false);
  });

  test('is shown on the first launch and not again after it was accepted', async () => {
    await renderHook(() => useFirstRunNotice());
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/welcome'));

    jest.mocked(router.push).mockClear();
    await acceptWelcome();
    await renderHook(() => useFirstRunNotice());
    await act(async () => {
      await Promise.resolve();
    });

    expect(router.push).not.toHaveBeenCalled();
  });
});
