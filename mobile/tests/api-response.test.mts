import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { interpretResponse, messageForStatus } from '../src/lib/api-response.ts';

const SCORES = {
  actinic_keratosis: 0.02,
  basal_cell_carcinoma: 0.02,
  melanoma: 0.02,
  nevus: 0.9,
  squamous_cell_carcinoma: 0.02,
  seborrheic_keratosis: 0.02,
};

const GOOD_BODY = JSON.stringify({
  mode: 'model',
  result_type: 'experimental_classification',
  outcome: 'classification_available',
  label: 'nevus',
  model_score: 0.9,
  class_scores: SCORES,
  should_retry: false,
  message: 'Experimental result only.',
  model_version: 'test-model',
});

describe('interpreting the backend reply', () => {
  test('a good reply becomes a result', () => {
    const result = interpretResponse(200, GOOD_BODY);

    assert.equal(result.ok, true);
    assert.equal(result.ok && result.response.label, 'nevus');
  });

  test('an error status becomes one plain message and never shows the server body', () => {
    const result = interpretResponse(500, 'Traceback: secret server details');

    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.message, messageForStatus(500));
    assert.equal(!result.ok && /Traceback|secret/.test(result.message), false);
  });

  test('each known status has its own message', () => {
    const statuses = [400, 413, 415, 503, 504, 500];
    const messages = new Set(statuses.map(messageForStatus));

    assert.equal(messages.size, statuses.length);
    assert.notEqual(messageForStatus(413), messageForStatus(415));
    assert.equal(messageForStatus(429), messageForStatus(503));
  });

  test('a reply that is not JSON, or not the expected shape, is rejected safely', () => {
    for (const body of ['not json', '{}', 'null', '[]', '{"outcome":"classification_available"}']) {
      const result = interpretResponse(200, body);

      assert.equal(result.ok, false, body);
    }
  });
});
