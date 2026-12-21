/** Selected credits for About > Acknowledgements. Source links are in the ML README. */
export type Acknowledgement = {
  id: string;
  name: string;
  credit: string;
  usedFor: string;
  license?: string;
};

export type AcknowledgementGroup = { title: string; items: Acknowledgement[] };

export const ACKNOWLEDGEMENTS: AcknowledgementGroup[] = [
  {
    title: 'Models',
    items: [
      {
        id: 'dermlip',
        name: 'DermLIP',
        credit: 'Siyuan Yan and colleagues, Monash University',
        usedFor: 'The large dermatology model that CLEAR’s model learned from.',
        license:
          'The maintainer specifies CC BY-NC 4.0. The access page also lists CC BY-NC-ND 4.0.',
      },
      {
        id: 'clip',
        name: 'CLIP',
        credit: 'Alec Radford and colleagues',
        usedFor: 'The ViT-B/32 model is the basis of the photo check.',
        license: 'The timm weight card lists Apache 2.0. The OpenCLIP library uses MIT.',
      },
      {
        id: 'efficientnet-b0',
        name: 'EfficientNet-B0',
        credit: 'Mingxing Tan and Quoc V. Le, with pretrained weights from Torchvision',
        usedFor: 'The classifier started from ImageNet-1K V1 weights and learned six categories.',
      },
      {
        id: 'medsiglip',
        name: 'MedSigLIP',
        credit: 'Google Research',
        usedFor: 'An early comparison of possible teacher models.',
        license: 'Health AI Developer Foundations terms of use',
      },
    ],
  },
  {
    title: 'Photos used for training and testing',
    items: [
      {
        id: 'pad-ufes-20',
        name: 'PAD-UFES-20',
        credit: 'A. G. C. Pacheco and colleagues, Federal University of Espírito Santo, Brazil',
        usedFor: 'Clinic photos of skin spots.',
        license: 'CC BY 4.0',
      },
      {
        id: 'hiba',
        name: 'Hospital Italiano de Buenos Aires',
        credit: '2019–2022 collection, ISIC Archive, doi:10.34970/587329',
        usedFor: 'Clinic photos of skin spots.',
        license: 'CC BY 4.0',
      },
      {
        id: 'ddi',
        name: 'Diverse Dermatology Images (DDI)',
        credit: 'Roxana Daneshjou and colleagues, Stanford University',
        usedFor: 'Training and testing the photo check across a range of skin tones.',
        license: 'Stanford DDI Research Use Agreement, personal noncommercial research only',
      },
      {
        id: 'mra-midas',
        name: 'MRA-MIDAS',
        credit: 'Melanoma Research Alliance and Stanford AIMI, doi:10.71718/15nz-jv40',
        usedFor: 'Clinical photos for training and testing the photo check.',
        license: 'Stanford AIMI research access terms',
      },
      {
        id: 'derm7pt',
        name: 'Derm7pt',
        credit: 'Jeremy Kawahara and colleagues, Seven-Point Checklist Dermatology Dataset',
        usedFor: 'Testing the photo check and training a separate experimental classifier.',
        license: 'CC BY-NC-ND 4.0',
      },
      {
        id: 'mcr-sl',
        name: 'MCR-SL',
        credit: 'Maria Castro-Fernandez and colleagues, Zenodo v2, doi:10.5281/zenodo.17306338',
        usedFor: 'Clinical phone photos for the offline study of model outputs.',
        license: 'CC BY (version unspecified)',
      },
      {
        id: 'scin',
        name: 'SCIN',
        credit: 'Google Research and Stanford Medicine',
        usedFor:
          'Phone photos for training and testing the photo check. Some group names come from self-reports.',
        license: 'SCIN Data Use License',
      },
      {
        id: 'open-images',
        name: 'Open Images',
        credit: 'Google, with photos by their Flickr authors',
        usedFor:
          'Everyday images for training and testing the photo check. Some training scenes also contain animals or food.',
        license: 'Annotations under CC BY 4.0. Individual photos listed under CC BY 2.0.',
      },
      {
        id: 'milk10k',
        name: 'MILK10k',
        credit: 'MILK study team, ISIC Archive, 2025, doi:10.34970/648456',
        usedFor: 'Clinical photos for a separate two-group study.',
        license: 'CC BY-NC 4.0',
      },
      {
        id: 'fitzpatrick17k',
        name: 'Fitzpatrick17k',
        credit: 'Matthew Groh and colleagues, with images from Atlas Dermatológico and DermaAmin',
        usedFor: 'An independent dataset for testing an experimental classifier.',
        license: 'CC BY-NC-SA 3.0 for the authors’ work. Separate rights apply to the photographs.',
      },
    ],
  },
  {
    title: 'Software',
    items: [
      {
        id: 'expo',
        name: 'Expo',
        credit: '650 Industries',
        usedFor: 'The app.',
        license: 'MIT License',
      },
      {
        id: 'react-native',
        name: 'React Native',
        credit: 'Meta',
        usedFor: 'The app.',
        license: 'MIT License',
      },
      {
        id: 'pytorch',
        name: 'PyTorch and torchvision',
        credit: 'The PyTorch Foundation',
        usedFor: 'Running the models.',
        license: 'BSD 3-Clause License',
      },
      {
        id: 'fastapi',
        name: 'FastAPI',
        credit: 'Sebastián Ramírez',
        usedFor: 'The server the app sends photos to.',
        license: 'MIT License',
      },
    ],
  },
];

export function findAcknowledgement(id: string): Acknowledgement | undefined {
  return ACKNOWLEDGEMENTS.flatMap((group) => group.items).find((item) => item.id === id);
}
