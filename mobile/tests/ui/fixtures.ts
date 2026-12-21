import type { ClassScores, PredictionResponse } from '../../src/lib/prediction';
import { createHistory } from '@/lib/history';

/** Use the History implementation with an in-memory index and preview store. */
export function createMemoryHistory() {
  const state = {
    index: null as string | null,
    images: new Set<string>(),
    stuck: new Set<string>(),
  };
  const history = createHistory({
    readIndex: async () => state.index,
    writeIndex: async (json) => {
      state.index = json;
    },
    clearIndex: async () => {
      state.index = null;
    },
    saveImage: async (_source, name) => {
      state.images.add(name);
    },
    imageUri: (name) => `file:///app/history/${name}`,
    deleteImage: async (name) => {
      if (state.stuck.has(name)) throw new Error('file is busy');
      state.images.delete(name);
    },
    clearImages: async () => {
      state.images.clear();
      state.stuck.clear();
    },
    listImages: async () => [...state.images],
  });
  return { history, state };
}

export const SCORES: ClassScores = {
  actinic_keratosis: 0.02,
  basal_cell_carcinoma: 0.02,
  melanoma: 0.02,
  nevus: 0.9,
  squamous_cell_carcinoma: 0.02,
  seborrheic_keratosis: 0.02,
};

export const CLASSIFICATION: PredictionResponse = {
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

export const UNCERTAIN: PredictionResponse = {
  mode: 'model',
  result_type: 'experimental_classification',
  outcome: 'classifier_uncertain',
  label: null,
  model_score: null,
  should_retry: true,
  message: 'No result is shown because the classifier was uncertain.',
  model_version: 'test-model',
};

export const UNSUPPORTED: PredictionResponse = {
  ...UNCERTAIN,
  outcome: 'unsupported_image',
  message: 'No result is shown because this photo type was not evaluated.',
};
