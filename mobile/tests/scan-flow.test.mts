import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { INITIAL_SCAN_STATE, isBusy, isFinished, scanReducer } from '../src/lib/scan-flow.ts';
import type { ScanState } from '../src/lib/scan-flow.ts';
import type { PredictionResponse } from '../src/lib/prediction.ts';

const SCORES = {
  actinic_keratosis: 0.02,
  basal_cell_carcinoma: 0.02,
  melanoma: 0.02,
  nevus: 0.9,
  squamous_cell_carcinoma: 0.02,
  seborrheic_keratosis: 0.02,
};

const CLASSIFICATION: PredictionResponse = {
  mode: 'model',
  result_type: 'experimental_classification',
  outcome: 'classification_available',
  label: 'nevus',
  model_score: 0.9,
  class_scores: SCORES,
  should_retry: false,
  message: 'Experimental result only.',
  model_version: 'test-model',
};

const UNCERTAIN: PredictionResponse = {
  mode: 'model',
  result_type: 'experimental_classification',
  outcome: 'classifier_uncertain',
  label: null,
  model_score: null,
  should_retry: true,
  message: 'No result is shown.',
  model_version: 'test-model',
};

function uploading(): ScanState {
  return scanReducer(INITIAL_SCAN_STATE, { type: 'started', imageUri: 'file:///photo.jpg' });
}

describe('scan flow', () => {
  test('starts idle and becomes busy only while uploading', () => {
    assert.equal(INITIAL_SCAN_STATE.kind, 'idle');
    assert.equal(isBusy(INITIAL_SCAN_STATE), false);
    assert.equal(isBusy(uploading()), true);
  });

  test('only a result, a decline or an error is finished (opens the result sheet)', () => {
    assert.equal(isFinished(INITIAL_SCAN_STATE), false);
    assert.equal(isFinished(uploading()), false);
    assert.equal(
      isFinished(scanReducer(uploading(), { type: 'succeeded', response: CLASSIFICATION })),
      true,
    );
    assert.equal(
      isFinished(scanReducer(uploading(), { type: 'succeeded', response: UNCERTAIN })),
      true,
    );
    assert.equal(isFinished(scanReducer(uploading(), { type: 'failed', message: 'x' })), true);
    assert.equal(
      isFinished(scanReducer(INITIAL_SCAN_STATE, { type: 'blocked', message: 'x' })),
      true,
    );
  });

  test('a classification becomes a result that keeps the photo and the response', () => {
    const state = scanReducer(uploading(), { type: 'succeeded', response: CLASSIFICATION });

    assert.equal(state.kind, 'result');
    assert.equal(state.kind === 'result' && state.imageUri, 'file:///photo.jpg');
    assert.equal(state.kind === 'result' && state.response.label, 'nevus');
  });

  test('every abstention becomes an abstained state with its own message', () => {
    const state = scanReducer(uploading(), { type: 'succeeded', response: UNCERTAIN });

    assert.deepEqual(state, {
      kind: 'abstained',
      mode: 'model',
      imageUri: 'file:///photo.jpg',
      outcome: 'classifier_uncertain',
      message: 'No result is shown.',
    });
  });

  test('a failed upload becomes an error that keeps the photo', () => {
    const state = scanReducer(uploading(), { type: 'failed', message: 'Network down.' });

    assert.deepEqual(state, {
      kind: 'error',
      imageUri: 'file:///photo.jpg',
      message: 'Network down.',
      canOpenSettings: false,
    });
  });

  test('a second photo cannot start while one is being classified', () => {
    const busy = uploading();

    assert.equal(scanReducer(busy, { type: 'started', imageUri: 'file:///other.jpg' }), busy);
    assert.equal(scanReducer(busy, { type: 'reset' }), busy);
    assert.equal(scanReducer(busy, { type: 'blocked', message: 'Denied.' }), busy);
  });

  test('cancelling returns to idle and a late answer is ignored', () => {
    const cancelled = scanReducer(uploading(), { type: 'cancelled' });

    assert.equal(cancelled.kind, 'idle');
    assert.equal(
      scanReducer(cancelled, { type: 'succeeded', response: CLASSIFICATION }),
      cancelled,
    );
    assert.equal(scanReducer(cancelled, { type: 'failed', message: 'Too late.' }), cancelled);
  });

  test('cancelling when nothing is uploading changes nothing', () => {
    const result = scanReducer(uploading(), { type: 'succeeded', response: CLASSIFICATION });

    assert.equal(scanReducer(result, { type: 'cancelled' }), result);
  });

  test('a blocked photo choice shows an error with no photo and can offer Settings', () => {
    const state = scanReducer(INITIAL_SCAN_STATE, {
      type: 'blocked',
      message: 'Camera access is off.',
      canOpenSettings: true,
    });

    assert.deepEqual(state, {
      kind: 'error',
      imageUri: null,
      message: 'Camera access is off.',
      canOpenSettings: true,
    });
  });

  test('after any outcome a new photo can start and reset goes back to idle', () => {
    const result = scanReducer(uploading(), { type: 'succeeded', response: CLASSIFICATION });
    const again = scanReducer(result, { type: 'started', imageUri: 'file:///next.jpg' });

    assert.equal(again.kind, 'uploading');
    assert.equal(scanReducer(result, { type: 'reset' }).kind, 'idle');
  });
});
