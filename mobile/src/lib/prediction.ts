/**
 * The shape of one `/predictions/demo` response, and the rules for when it may be shown.
 * This file imports nothing, so the tests can run it directly under plain Node.
 */

/**
 * The categories the model can name, in the model's own order. They are the model's vocabulary,
 * not a description of any photo, and they carry no severity or medical meaning. A test checks this
 * list against `ml/model.json`.
 */
export const MODEL_CATEGORY_LABELS = [
  'actinic_keratosis',
  'basal_cell_carcinoma',
  'melanoma',
  'nevus',
  'squamous_cell_carcinoma',
  'seborrheic_keratosis',
] as const;

export type ModelCategory = (typeof MODEL_CATEGORY_LABELS)[number];

export function isModelCategory(value: unknown): value is ModelCategory {
  return typeof value === 'string' && (MODEL_CATEGORY_LABELS as readonly string[]).includes(value);
}

export type PredictionOutcome =
  'classification_available' | 'classifier_uncertain' | 'poor_image_quality' | 'unsupported_image';

/** Normalized, uncalibrated model scores by category. They are not probabilities of disease. */
export type ClassScores = Record<ModelCategory, number>;

export type PredictionResponse = {
  mode: 'model' | 'mock';
  result_type: 'experimental_classification' | 'simulated_classification';
  outcome: PredictionOutcome;
  label: string | null;
  model_score: number | null;
  class_scores?: ClassScores | null;
  should_retry: boolean;
  message: string;
  model_version: string;
};

export type ClassScoreRow = {
  label: ModelCategory;
  score: number;
};

// The backend sends float32 softmax values through JSON, so both comparisons need a little slack.
const SUM_TOLERANCE = 1e-3;
const TOP_SCORE_TOLERANCE = 1e-6;

/** Only actual model identifiers may be recorded in History. */
export function isModelVersion(value: unknown): value is string {
  return (
    typeof value === 'string' && value.trim().length > 0 && value.trim().toLowerCase() !== 'mock'
  );
}

export function isPredictionResponse(value: unknown): value is PredictionResponse {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<PredictionResponse>;
  const validOutcome =
    result.outcome === 'classification_available' ||
    result.outcome === 'classifier_uncertain' ||
    result.outcome === 'poor_image_quality' ||
    result.outcome === 'unsupported_image';
  if (
    // Older clients only accept experimental_classification. A sample must never look like one.
    result.result_type !==
      (result.mode === 'mock' ? 'simulated_classification' : 'experimental_classification') ||
    !validOutcome ||
    typeof result.should_retry !== 'boolean' ||
    typeof result.message !== 'string' ||
    (result.mode !== 'model' && result.mode !== 'mock') ||
    (result.mode === 'mock'
      ? result.model_version !== 'mock'
      : !isModelVersion(result.model_version))
  ) {
    return false;
  }

  if (result.outcome !== 'classification_available') {
    // An abstention that carries scores would leak the categories the model was weighing, so it is
    // rejected outright instead of being shown with the scores stripped.
    return (
      result.label === null &&
      result.model_score === null &&
      result.should_retry === true &&
      result.class_scores == null
    );
  }
  return (
    typeof result.label === 'string' &&
    isModelCategory(result.label) &&
    typeof result.model_score === 'number' &&
    Number.isFinite(result.model_score) &&
    result.model_score >= 0 &&
    result.model_score <= 1 &&
    result.should_retry === false &&
    // Scores may be missing, which only costs the per-category list. Scores that are present but
    // inconsistent make the whole response invalid.
    (result.class_scores == null ||
      isConsistentClassScores(result.class_scores, result.label, result.model_score))
  );
}

export function isConsistentClassScores(
  value: unknown,
  label: string,
  modelScore: number,
): value is ClassScores {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const scores = value as Record<string, unknown>;
  if (Object.keys(scores).length !== MODEL_CATEGORY_LABELS.length) return false;

  let total = 0;
  let topScore = -Infinity;
  for (const category of MODEL_CATEGORY_LABELS) {
    const score = scores[category];
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      return false;
    }
    total += score;
    if (score > topScore) topScore = score;
  }
  if (Math.abs(total - 1) > SUM_TOLERANCE) return false;
  if (!isModelCategory(label) || scores[label] !== topScore) return false;
  return Math.abs(topScore - modelScore) <= TOP_SCORE_TOLERANCE;
}

/** Rows for the per-category list. Only a shown classification with consistent scores has any. */
export function displayableClassScores(
  result: PredictionResponse | null | undefined,
): ClassScoreRow[] | null {
  if (!result || result.outcome !== 'classification_available') return null;
  const { class_scores: scores, label, model_score: modelScore } = result;
  if (scores == null || label === null || modelScore === null) return null;
  if (!isConsistentClassScores(scores, label, modelScore)) return null;
  return sortedClassScoreRows(scores);
}

/** Highest score first. Ties keep the model's category order so the list never jumps around. */
export function sortedClassScoreRows(scores: ClassScores): ClassScoreRow[] {
  return MODEL_CATEGORY_LABELS.map((label) => ({ label, score: scores[label] })).sort(
    (left, right) => right.score - left.score,
  );
}
