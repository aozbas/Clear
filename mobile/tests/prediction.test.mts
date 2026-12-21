import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  displayableClassScores,
  isConsistentClassScores,
  isPredictionResponse,
  sortedClassScoreRows,
} from '../src/lib/prediction.ts';
import type { ClassScores, PredictionResponse } from '../src/lib/prediction.ts';

const CLASS_SCORES: ClassScores = {
  actinic_keratosis: 0.02,
  basal_cell_carcinoma: 0.02,
  melanoma: 0.02,
  nevus: 0.9,
  squamous_cell_carcinoma: 0.02,
  seborrheic_keratosis: 0.02,
};

function classification(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    result_type: 'experimental_classification',
    outcome: 'classification_available',
    mode: 'model',
    label: 'nevus',
    model_score: 0.9,
    class_scores: { ...CLASS_SCORES },
    should_retry: false,
    message: 'Experimental result only.',
    model_version: 'test-model',
    ...overrides,
  };
}

function abstention(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    result_type: 'experimental_classification',
    outcome: 'classifier_uncertain',
    mode: 'model',
    label: null,
    model_score: null,
    should_retry: true,
    message: 'No result is shown.',
    model_version: 'test-model',
    ...overrides,
  };
}

describe('parsing a prediction response', () => {
  test('requires explicit mode, consistent model identity and a nonblank version', () => {
    for (const response of [classification, abstention]) {
      const sample = {
        mode: 'mock',
        model_version: 'mock',
        result_type: 'simulated_classification',
      };
      assert.ok(isPredictionResponse(response(sample)));
      for (const fields of [
        { result_type: 'simulated_classification' },
        { ...sample, result_type: 'experimental_classification' },
        { ...sample, model_version: 'real' },
        { mode: undefined },
        { mode: 'other' },
        { mode: 'mock' },
        { mode: 'mock', model_version: ' MOCK ' },
        { model_version: 'mock' },
        { model_version: ' MOCK ' },
        { model_version: '   ' },
        { model_version: null },
      ]) {
        assert.equal(isPredictionResponse(response(fields)), false);
      }
    }
  });
  test('accepts a classification with consistent scores', () => {
    const value = classification();

    assert.equal(isPredictionResponse(value), true);
    assert.deepEqual((value as PredictionResponse).class_scores, CLASS_SCORES);
  });

  test('accepts a classification that carries no scores at all', () => {
    assert.equal(isPredictionResponse(classification({ class_scores: undefined })), true);
    assert.equal(isPredictionResponse(classification({ class_scores: null })), true);
  });

  test('rejects scores whose top entry disagrees with the label or score', () => {
    assert.equal(
      isPredictionResponse(classification({ label: 'melanoma', model_score: 0.02 })),
      false,
    );
    assert.equal(isPredictionResponse(classification({ model_score: 0.75 })), false);
  });

  test('rejects malformed, incomplete or unlabelled scores', () => {
    const { melanoma: _dropped, ...incomplete } = CLASS_SCORES;
    const malformed: Record<string, unknown> = {
      unlabelled_array: Object.values(CLASS_SCORES),
      incomplete,
      unknown_label: { ...incomplete, unknown_category: 0.02 },
      non_numeric: { ...CLASS_SCORES, melanoma: '0.02' },
      out_of_range: { ...CLASS_SCORES, melanoma: -0.02 },
      not_finite: { ...CLASS_SCORES, melanoma: Number.NaN },
      does_not_sum_to_one: { ...CLASS_SCORES, melanoma: 0.4 },
      not_an_object: '0.9',
    };
    for (const [name, class_scores] of Object.entries(malformed)) {
      assert.equal(isPredictionResponse(classification({ class_scores })), false, name);
    }
  });

  test('rejects an abstention that leaks scores and accepts one that does not', () => {
    assert.equal(isPredictionResponse(abstention()), true);
    assert.equal(isPredictionResponse(abstention({ class_scores: { ...CLASS_SCORES } })), false);
    assert.equal(isPredictionResponse(abstention({ class_scores: null })), true);
  });

  test('rejects forbidden combinations of outcome and fields', () => {
    assert.equal(isPredictionResponse(null), false);
    assert.equal(isPredictionResponse(classification({ outcome: 'made_up' })), false);
    assert.equal(isPredictionResponse(classification({ label: 'unknown_category' })), false);
    assert.equal(isPredictionResponse(classification({ should_retry: true })), false);
    assert.equal(isPredictionResponse(abstention({ label: 'nevus' })), false);
    assert.equal(isPredictionResponse(classification({ result_type: 'scan' })), false);
  });

  test('a tie is consistent only while the label is among the top categories', () => {
    const tied = Object.fromEntries(Object.keys(CLASS_SCORES).map((key) => [key, 1 / 6]));

    assert.equal(isConsistentClassScores(tied, 'nevus', 1 / 6), true);
    assert.equal(
      isConsistentClassScores({ ...tied, nevus: 0, melanoma: 2 / 6 }, 'nevus', 0),
      false,
    );
  });
});

describe('the per-category list', () => {
  test('exists only for a shown classification that carries scores', () => {
    assert.notEqual(displayableClassScores(classification() as PredictionResponse), null);
    assert.equal(displayableClassScores(abstention() as PredictionResponse), null);
    assert.equal(
      displayableClassScores(classification({ class_scores: null }) as PredictionResponse),
      null,
    );
    assert.equal(displayableClassScores(null), null);
  });

  test('is never offered for inconsistent scores that slipped past the parser', () => {
    const tampered = classification({
      class_scores: { ...CLASS_SCORES, melanoma: 0.4 },
    }) as PredictionResponse;

    assert.equal(displayableClassScores(tampered), null);
  });

  test('sorts by score, highest first, and keeps every category', () => {
    const rows = sortedClassScoreRows(CLASS_SCORES);

    assert.equal(rows.length, 6);
    assert.equal(rows[0].label, 'nevus');
    assert.equal(rows[0].score, 0.9);
    for (let index = 1; index < rows.length; index += 1) {
      assert.ok(rows[index - 1].score >= rows[index].score);
    }
  });
});
