import { CancelledError, predictImage } from '@/lib/api';
import { messageForStatus } from '@/lib/api-response';
import { File } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { CLASSIFICATION } from './fixtures';

jest.mock('@/lib/config', () => ({
  API_BASE_URL: 'http://192.168.1.42:8000',
  REQUEST_TIMEOUT_MS: 30_000,
}));

// Fixtures specify file availability and size for each URI.
jest.mock('expo-file-system', () => {
  class MockFile {
    static fixtures: Record<string, { exists: boolean; size: number }> = {};
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return MockFile.fixtures[this.uri]?.exists ?? false;
    }
    get size() {
      return MockFile.fixtures[this.uri]?.size ?? 0;
    }
  }
  return { File: MockFile };
});

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const fixtures = (
  File as unknown as { fixtures: Record<string, { exists: boolean; size: number }> }
).fixtures;
const send = jest.mocked(fetch);
const URI = 'file:///cache/prepared.jpg';

function reply(status: number, body: unknown) {
  return {
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  for (const key of Object.keys(fixtures)) delete fixtures[key];
  fixtures[URI] = { exists: true, size: 200_000 };
});

afterEach(() => {
  jest.useRealTimers();
});

describe('sending a photo to the classifier', () => {
  test('sends only the image bytes, as one POST with nothing identifying', async () => {
    send.mockResolvedValue(reply(200, CLASSIFICATION));

    const result = await predictImage(URI, new AbortController().signal);

    expect(result).toEqual({ ok: true, response: CLASSIFICATION });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe('http://192.168.1.42:8000/predictions/demo');
    expect(Object.keys(init ?? {}).sort()).toEqual([
      'body',
      'credentials',
      'headers',
      'method',
      'redirect',
      'signal',
    ]);
    expect(init?.credentials).toBe('omit');
    expect(init?.redirect).toBe('error');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'image/jpeg', Accept: 'application/json' });
    expect((init?.body as unknown as { uri: string }).uri).toBe(URI);
  });

  test.each([400, 413, 415, 429, 503, 504, 500])(
    'a %i reply becomes one plain message',
    async (status) => {
      send.mockResolvedValue(reply(status, 'secret server details'));

      const result = await predictImage(URI, new AbortController().signal);

      expect(result).toEqual({ ok: false, message: messageForStatus(status) });
    },
  );

  test('a reply of the wrong shape is rejected', async () => {
    send.mockResolvedValue(reply(200, { surprise: true }));

    const result = await predictImage(URI, new AbortController().signal);

    expect(result.ok).toBe(false);
  });

  test('an unreachable server says how to check the connection', async () => {
    send.mockRejectedValue(new TypeError('Network request failed'));

    const result = await predictImage(URI, new AbortController().signal);

    expect(result).toEqual({
      ok: false,
      message: 'Could not reach the classifier. Check that it is running on the same Wi-Fi.',
    });
  });

  test('a server that never answers times out after 30 seconds', async () => {
    send.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    const pending = predictImage(URI, new AbortController().signal);
    await jest.advanceTimersByTimeAsync(30_000);

    expect(await pending).toEqual({
      ok: false,
      message: 'The request timed out. Check the connection and try again.',
    });
  });

  test('Cancel stops the upload and is reported as a cancel, not as a failure', async () => {
    send.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const cancel = new AbortController();

    const pending = predictImage(URI, cancel.signal);
    pending.catch(() => undefined);
    cancel.abort();

    await expect(pending).rejects.toBeInstanceOf(CancelledError);
  });

  test('a scan that was cancelled before it started sends nothing', async () => {
    const cancel = new AbortController();
    cancel.abort();

    await expect(predictImage(URI, cancel.signal)).rejects.toBeInstanceOf(CancelledError);
    expect(send).not.toHaveBeenCalled();
  });

  test('a photo that is gone or too large is refused politely without any network call', async () => {
    fixtures['file:///gone.jpg'] = { exists: false, size: 0 };
    fixtures['file:///huge.jpg'] = { exists: true, size: 9 * 1024 * 1024 };

    const gone = await predictImage('file:///gone.jpg', new AbortController().signal);
    const huge = await predictImage('file:///huge.jpg', new AbortController().signal);

    expect(gone).toMatchObject({
      ok: false,
      message: expect.stringMatching(/no longer available/),
    });
    expect(huge).toMatchObject({ ok: false, message: expect.stringMatching(/too large/) });
    expect(send).not.toHaveBeenCalled();
  });
});
