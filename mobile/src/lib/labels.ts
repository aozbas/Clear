import { isModelCategory, type ModelCategory } from './prediction.ts';

export const RESULT_LIMITS =
  'The model has missed melanomas in phone photos. No result can rule out disease. This is not a diagnosis. The score does not tell you the chance of disease. Talk to a healthcare professional about any skin concern.';

const NAMES: Record<ModelCategory, string> = {
  actinic_keratosis: 'Actinic keratosis',
  basal_cell_carcinoma: 'Basal cell carcinoma',
  melanoma: 'Melanoma',
  nevus: 'Nevus',
  squamous_cell_carcinoma: 'Squamous cell carcinoma',
  seborrheic_keratosis: 'Seborrheic keratosis',
};

/** The category's plain name. It never describes a photo or says anything about health. */
export function displayLabel(label: string | null | undefined): string {
  if (!label) return 'No category shown';
  return isModelCategory(label) ? NAMES[label] : 'Unknown category';
}

/** The model score as a percentage of the model's own output, for example "82%". */
export function formatScore(score: number | null | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '--';
  return `${Math.round(score * 100)}%`;
}

/** A saved time for people to read, for example "Nov 3, 2026, 2:15 PM". */
export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * The short date a list shows, as in Mail: the time for today, "Yesterday", the weekday within the
 * last week, and a short numeric date before that.
 */
export function formatListDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysAgo = Math.round((day(now) - day(date)) / 86_400_000);
  if (daysAgo === 0)
    return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo > 1 && daysAgo < 7) return date.toLocaleDateString(undefined, { weekday: 'long' });
  // Older, or in the future after the phone's clock was corrected.
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: '2-digit' });
}

/** Short titles for the situations where the model shows no category. */
export const ABSTENTION_TITLES = {
  classifier_uncertain: 'Too uncertain to classify',
  poor_image_quality: 'Not enough visible detail',
  unsupported_image: 'Photo type not evaluated',
} as const;
