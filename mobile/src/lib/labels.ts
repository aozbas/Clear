import { isModelCategory, type ModelCategory } from './prediction.ts';
import type { AbstainedOutcome } from './scan-flow.ts';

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

/** Reserve 0% and 100% for exact endpoints. Speak inequalities even when punctuation is muted. */
export function formatScore(score: number | null | undefined, spoken = false): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '--';
  if (score > 0 && score < 0.01) return spoken ? 'less than 1 percent' : '<1%';
  if (score >= 0.995 && score < 1) return spoken ? 'more than 99 percent' : '>99%';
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

/** Only the validated outcome determines the explanation. Never display server-provided prose. */
export const DECLINES = {
  classifier_uncertain: {
    title: 'Too uncertain to classify',
    message: 'No category scored high enough to show. Try another sample photo.',
  },
  poor_image_quality: {
    title: 'Not enough visible detail',
    message: 'Choose a larger, sharper sample with one spot in the center.',
  },
  unsupported_image: {
    title: 'Photo declined',
    message:
      'Clear couldn’t classify this photo. Try a different sample with one spot in the center.',
  },
} satisfies Record<AbstainedOutcome, { title: string; message: string }>;
