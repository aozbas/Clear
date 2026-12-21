import { File } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { interpretResponse, MAX_UPLOAD_BYTES, type ApiResult } from './api-response';
import { API_BASE_URL, REQUEST_TIMEOUT_MS } from './config';

/** Thrown when the person cancels, so the screen can tell it apart from a real failure. */
export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

/**
 * Sends one JPEG to the backend as the raw request body and returns one displayable result.
 * The backend keeps nothing. Nothing but the image bytes is sent: no name, no account, no ID.
 */
export async function predictImage(uri: string, signal: AbortSignal): Promise<ApiResult> {
  if (!__DEV__ && !API_BASE_URL.startsWith('https://')) {
    return { ok: false, message: 'The classifier is not securely configured.' };
  }

  const file = new File(uri);
  if (!file.exists) {
    return { ok: false, message: 'That photo is no longer available. Choose it again.' };
  }
  if ((file.size ?? 0) > MAX_UPLOAD_BYTES) {
    return { ok: false, message: 'That photo is too large. Choose a smaller one.' };
  }

  const controller = new AbortController();
  const forwardCancel = () => controller.abort();
  signal.addEventListener('abort', forwardCancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    if (signal.aborted) throw new CancelledError();
    const response = await fetch(`${API_BASE_URL}/predictions/demo`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'image/jpeg', Accept: 'application/json' },
      body: file,
      signal: controller.signal,
    });
    return interpretResponse(response.status, await response.text());
  } catch (error) {
    if (error instanceof CancelledError || signal.aborted) throw new CancelledError();
    if (timedOut) {
      return { ok: false, message: 'The request timed out. Check the connection and try again.' };
    }
    return {
      ok: false,
      message: 'Could not reach the classifier. Check that it is running on the same Wi-Fi.',
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', forwardCancel);
  }
}
