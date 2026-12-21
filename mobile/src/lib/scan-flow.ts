import type { PredictionOutcome, PredictionResponse } from './prediction.ts';

/**
 * One scan from choosing a photo to seeing the outcome, as a small state machine.
 * It is pure: no network, no files, no React. The screen sends events and shows the state.
 */

export type AbstainedOutcome = Exclude<PredictionOutcome, 'classification_available'>;

export type ScanState =
  | { kind: 'idle' }
  | { kind: 'uploading'; imageUri: string }
  | { kind: 'result'; imageUri: string; response: PredictionResponse }
  | {
      kind: 'abstained';
      imageUri: string;
      mode: PredictionResponse['mode'];
      outcome: AbstainedOutcome;
      message: string;
    }
  | { kind: 'error'; imageUri: string | null; message: string; canOpenSettings: boolean };

export type ScanEvent =
  | { type: 'started'; imageUri: string }
  | { type: 'succeeded'; response: PredictionResponse }
  | { type: 'failed'; message: string }
  | { type: 'blocked'; message: string; canOpenSettings?: boolean }
  | { type: 'cancelled' }
  | { type: 'reset' };

export const INITIAL_SCAN_STATE: ScanState = { kind: 'idle' };

export function isBusy(state: ScanState): boolean {
  return state.kind === 'uploading';
}

/** A finished scan has something to show in the result sheet: a result, a decline or an error. */
export function isFinished(state: ScanState): boolean {
  return state.kind === 'result' || state.kind === 'abstained' || state.kind === 'error';
}

export function scanReducer(state: ScanState, event: ScanEvent): ScanState {
  switch (event.type) {
    case 'started':
      // A second photo cannot start while one is still being classified.
      return isBusy(state) ? state : { kind: 'uploading', imageUri: event.imageUri };

    case 'succeeded': {
      // A late answer after Cancel must not replace what the person is now looking at.
      if (state.kind !== 'uploading') return state;
      const { response } = event;
      if (response.outcome === 'classification_available') {
        return { kind: 'result', imageUri: state.imageUri, response };
      }
      return {
        kind: 'abstained',
        mode: response.mode,
        imageUri: state.imageUri,
        outcome: response.outcome,
        message: response.message,
      };
    }

    case 'failed':
      if (state.kind !== 'uploading') return state;
      return {
        kind: 'error',
        imageUri: state.imageUri,
        message: event.message,
        canOpenSettings: false,
      };

    case 'blocked':
      // The photo could not even be chosen, for example because access was denied.
      if (isBusy(state)) return state;
      return {
        kind: 'error',
        imageUri: null,
        message: event.message,
        canOpenSettings: event.canOpenSettings ?? false,
      };

    case 'cancelled':
      return state.kind === 'uploading' ? INITIAL_SCAN_STATE : state;

    case 'reset':
      return isBusy(state) ? state : INITIAL_SCAN_STATE;
  }
}
