import { isPredictionResponse, type PredictionResponse } from './prediction.ts';

export type ApiResult = { ok: true; response: PredictionResponse } | { ok: false; message: string };

/** The largest photo the backend accepts. The app checks first so it can say so politely. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** Plain messages for the backend's error codes. They never include anything the server sent. */
export function messageForStatus(status: number): string {
  if (status === 400) return 'The upload was interrupted. Choose the photo again.';
  if (status === 413) return 'That photo is too large. Choose a smaller one.';
  if (status === 415) return 'Choose a complete JPEG or PNG photo.';
  if (status === 429 || status === 503) {
    return 'The classifier is busy or unavailable. Try again in a moment.';
  }
  if (status === 504) return 'The classification took too long. Try again.';
  return 'The classification could not be completed. Try again later.';
}

/** Turns an HTTP status and body text into a displayable result, or one safe error message. */
export function interpretResponse(status: number, bodyText: string): ApiResult {
  if (status < 200 || status >= 300) return { ok: false, message: messageForStatus(status) };

  let value: unknown = null;
  try {
    value = JSON.parse(bodyText);
  } catch {
    // The message below deliberately leaves out the server's body.
  }
  if (!isPredictionResponse(value)) {
    return { ok: false, message: 'The server sent an unexpected reply. Try again later.' };
  }
  return { ok: true, response: value };
}
