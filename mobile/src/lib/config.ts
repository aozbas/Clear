/** Where the backend lives. Set EXPO_PUBLIC_API_URL in mobile/.env (see .env.example). */
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || 'http://localhost:8000').replace(
  /\/$/,
  '',
);

export const REQUEST_TIMEOUT_MS = 30_000;

/** Only the host, for showing where photos are sent. */
export function apiHost(): string {
  try {
    return new URL(API_BASE_URL).host;
  } catch {
    return API_BASE_URL;
  }
}
