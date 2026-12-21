import results from '@/lib/model-results.json';
import { colors } from '@/theme/colors';
import { Stack } from 'expo-router';
import { ScrollView, Text } from 'react-native';

// The ML guide describes the studies behind these aggregate results.
const r = results;
const sections = [
  {
    title: 'What a result means',
    paragraphs: [
      'Clear is an educational project. It can miss melanoma. A label, a high score or no answer can never rule out disease. The score is a number from the model, not the chance of disease.',
    ],
  },
  {
    title: 'What happened on phone photos',
    paragraphs: [
      `In a small study, the model missed all ${r.phoneMelanomas} melanomas. It labeled ${r.phoneOther} as a nevus or seborrheic keratosis and gave no answer for ${r.phoneDeclined}.`,
      `An offline test applied Clear’s display rules to clinical phone photos from MCR-SL. It used one photo for each of ${r.lesions} spots on ${r.people} people.`,
      'For this comparison, the “check” group included melanoma, actinic keratosis, basal cell carcinoma and squamous cell carcinoma. The other group included nevus and seborrheic keratosis.',
      `Of ${r.checkGroup} spots in the “check” group, ${r.matched} received a label in that group, ${r.other} received a label in the other group and ${r.declined} got no answer. The full app’s accuracy across all six categories on everyday phone photos remains unknown.`,
    ],
  },
  {
    title: 'Clinic photos',
    paragraphs: [
      `Across five test folds, the classifier answered on ${r.answered.toLocaleString('en-US')} of ${r.photos.toLocaleString('en-US')} photos before the separate photo check. It was correct on ${r.accuracyPercent}% of those answers. It correctly labeled ${r.melanomasCorrect} of ${r.melanomas} melanomas and ${r.squamousCorrect} of ${r.squamous} squamous cell carcinomas.`,
      `Macro-F1 gives each category equal weight. Counting unanswered photos as misses, Clear scored ${r.macroF1} and its teacher DermLIP scored ${r.teacherMacroF1}. Training on one clinic source and testing on the other gave Clear a mean of ${r.transferMacroF1}.`,
      'Related photos crossed some historical splits. Some test sets were reused during development. Treat these numbers as research results with those limits.',
    ],
  },
  {
    title: 'The photo check',
    paragraphs: [
      `A separate model filters images before classification. It accepted ${r.acceptedPercent}% of the DDI and derm7pt test photos of skin spots, ${r.growthsAccepted} of ${r.growths} phone photos grouped as growths in SCIN, and ${r.everydayAccepted} of ${r.everyday.toLocaleString('en-US')} everyday test images. Some SCIN groups rely on self-reports. Passing the check does not guarantee a usable result.`,
    ],
  },
  {
    title: 'Size and speed',
    paragraphs: [
      `The server uses ${r.totalMB} MB of model files. The classifier (${r.classifierMB} MB) took about ${r.classifierMs} ms on an Intel Xeon. The photo check (${r.gateMB} MB) took about ${r.gateMs} ms on an AMD EPYC. These separate processor tests don’t measure the time a scan takes on your phone.`,
    ],
  },
  {
    title: 'A separate experiment',
    paragraphs: [
      `A proposed replacement matched ${r.candidateMatched} of ${r.checkGroup} “check” cases, including ${r.candidateMelanomas} of ${r.phoneMelanomas} melanomas. It failed the study criteria, so Clear doesn’t use it. Resampling those same misses can’t show how often it would catch melanoma in new photos.`,
    ],
  },
];

export default function ModelScreen() {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Stack.Screen options={{ title: 'About the Model' }} />
      {sections.flatMap(({ title, paragraphs }) => [
        <Text
          key={title}
          accessibilityRole="header"
          style={{ fontWeight: '600', fontSize: 20, color: colors.label }}
        >
          {title}
        </Text>,
        ...paragraphs.map((paragraph) => (
          <Text
            key={paragraph}
            selectable
            style={{ fontSize: 17, lineHeight: 22, color: colors.label }}
          >
            {paragraph}
          </Text>
        )),
      ])}
    </ScrollView>
  );
}
