import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { DECLINES, displayLabel, formatListDate, formatScore } from '../src/lib/labels.ts';
import { MODEL_CATEGORY_LABELS } from '../src/lib/prediction.ts';

describe('the app and the model agree', () => {
  test('the model page describes the two deployed files and the frozen display policy', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../ml/model.json', import.meta.url), 'utf8'),
    );
    const figures = JSON.parse(
      readFileSync(new URL('../src/lib/model-results.json', import.meta.url), 'utf8'),
    );
    assert.equal(figures.version, manifest.id);
    assert.deepEqual(manifest.labels, [
      'actinic_keratosis',
      'basal_cell_carcinoma',
      'melanoma',
      'nevus',
      'squamous_cell_carcinoma',
      'seborrheic_keratosis',
    ]);
    assert.equal(manifest.architecture, 'efficientnet_b0');
    assert.equal(manifest.photo_gate.architecture, 'clip_b32_torchscript');
    for (const stage of [manifest, manifest.photo_gate]) {
      assert.equal(stage.preprocessing, 'center_square_256_resize_224_imagenet_normalization');
    }
    assert.equal(figures.classifierSha256, manifest.checkpoint.sha256);
    assert.equal(figures.gateSha256, manifest.photo_gate.checkpoint.sha256);
    assert.equal(manifest.min_display_score, 0.6);
    assert.equal(manifest.photo_gate.threshold_logit, -0.10167663305519836);
    assert.deepEqual(manifest.input_gate, { method: 'unsupported_output', threshold: 0.5 });
    assert.equal(
      figures.totalMB,
      Math.round((manifest.checkpoint.bytes + manifest.photo_gate.checkpoint.bytes) / 1e6),
    );
    assert.equal(figures.candidatePassed, false);
    assert.equal(figures.phoneMatched, 0);
    assert.equal(figures.phoneOther + figures.phoneDeclined, figures.phoneMelanomas);
    assert.equal(figures.matched + figures.other + figures.declined, figures.checkGroup);
  });

  test('the app lists exactly the categories named in ml/model.json, in the same order', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../ml/model.json', import.meta.url), 'utf8'),
    ) as { labels: string[] };

    assert.deepEqual([...MODEL_CATEGORY_LABELS], manifest.labels);
  });

  test('every category has a readable name', () => {
    for (const label of MODEL_CATEGORY_LABELS) {
      const name = displayLabel(label);

      assert.notEqual(name, 'Unknown category', label);
      assert.match(name, /^[A-Z][a-z]/);
    }
  });
});

describe('display helpers', () => {
  test('unknown or missing categories never show a made-up name', () => {
    assert.equal(displayLabel(null), 'No category shown');
    assert.equal(displayLabel(undefined), 'No category shown');
    assert.equal(displayLabel('something_else'), 'Unknown category');
  });

  test('scores show as whole percentages and bad values show a dash', () => {
    assert.equal(formatScore(0.824), '82%');
    assert.equal(formatScore(1), '100%');
    assert.equal(formatScore(0), '0%');
    assert.equal(formatScore(null), '--');
    assert.equal(formatScore(Number.NaN), '--');
  });

  test('rounding never turns a fractional score into zero or a perfect score', () => {
    for (const value of [Number.MIN_VALUE, 0.003, 0.00999]) {
      assert.equal(formatScore(value), '<1%');
      assert.equal(formatScore(value, true), 'less than 1 percent');
    }
    assert.equal(formatScore(0.01), '1%');
    assert.equal(formatScore(0.994), '99%');
    assert.equal(formatScore(0.995), '>99%');
    assert.equal(formatScore(0.999, true), 'more than 99 percent');
  });

  test('each way the model can decline to answer has a local explanation', () => {
    assert.deepEqual(Object.keys(DECLINES).sort(), [
      'classifier_uncertain',
      'poor_image_quality',
      'unsupported_image',
    ]);
  });
});

describe('list dates', () => {
  const now = new Date(2026, 11, 16, 20, 51);
  const at = (days: number, hour = 9) => new Date(2026, 11, 16 - days, hour, 5).toISOString();

  test('today shows the time, yesterday says so, the last week shows the weekday', () => {
    const today = new Date(at(0));
    assert.equal(
      formatListDate(at(0), now),
      today.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    );
    assert.equal(formatListDate(at(1, 23), now), 'Yesterday');
    assert.equal(
      formatListDate(at(6), now),
      new Date(at(6)).toLocaleDateString(undefined, { weekday: 'long' }),
    );
  });

  test('a date in the future, after a clock change, shows the short date, not a time', () => {
    const tomorrow = new Date(2026, 11, 17, 9, 5).toISOString();
    assert.equal(
      formatListDate(tomorrow, now),
      new Date(tomorrow).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'numeric',
        year: '2-digit',
      }),
    );
  });

  test('older results show a short numeric date', () => {
    assert.equal(
      formatListDate(at(7), now),
      new Date(at(7)).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'numeric',
        year: '2-digit',
      }),
    );
  });
});
