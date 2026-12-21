# Clear ML

<p align="center"><b>CLIP screens the photo. EfficientNet-B0 scores six lesion categories.</b></p>

The [backend](../backend/README.md) runs both models in PyTorch on the same [center crop resized to 224 × 224](preprocessing.py). If CLIP accepts the photo, EfficientNet-B0 can still [reject the input](decision.py) when its seventh output, “unsupported,” scores 0.50 or higher.

For supported inputs, the six category scores sum to 1. By default, the API withholds the label and scores if the highest score falls below 0.60. Scores do not measure medical risk. Never use Clear to make medical decisions.

## Phone study

**Clear missed all eight melanomas.** Five received a nevus or seborrheic keratosis label. Three received no answer.

The primary MCR-SL analysis used the lowest-numbered photo for each of 220 lesions from 59 people. The offline evaluation applied Clear’s photo filter and display rules to these clinical phone photos, then grouped the six labels for analysis.

All 51 lesions below belonged to the study’s “check” group. **In** counts predictions inside that group, including any of the four labels in the first column. **Out** counts predictions outside it, either nevus or seborrheic keratosis.

| Diagnosis | In | Out | No answer |
| :--- | ---: | ---: | ---: |
| Melanoma | **0** | 5 | 3 |
| Actinic keratosis | 3 | 0 | 7 |
| Basal cell carcinoma | 7 | 6 | 16 |
| Squamous cell carcinoma | 1 | 0 | 3 |
| **Total** | **11** | **11** | **29** |

A group match can include an incorrect category. Six-class accuracy on everyday phone photos remains unknown.

A separate two-group DermLIP model matched 17 of the 51 cases and missed all eight melanomas. It failed the study criteria. Clear does not use it.

## What the data can tell us

The classifier learned from **2,298 PAD-UFES-20 photos and 309 HIBA photos**. Only 111 of the 2,607 images showed melanoma. Several photos can show the same person or lesion, so the image count overstates the number of independent examples.

With just two clinical sources, it is hard to separate features of a lesion from differences in lighting, cameras and how each clinic frames a photo. Scores fell when training and testing used different sources. The phone study adds an independent check, but eight melanomas are too few to estimate how often the app would miss one in a larger population.

The next useful test would use more people, more examples of the rarer categories and a wider range of skin tones, phones and lighting conditions. All photos of one person should stay in one split, with a separate test set held back until the models and thresholds are fixed.

## Classifier alone

Training combined PAD-UFES and HIBA labels with DermLIP teacher outputs. The five-fold evaluation tested five separately trained classifiers without the CLIP filter. Each photo appeared in a test fold once. The final classifier trained on all 2,607 photos.

| Classifier output | Photos |
| :--- | ---: |
| Correct label | 1,416 |
| Incorrect label | 350 |
| No answer | 841 |
| **Total** | **2,607** |

The classifier labeled **1,766 of 2,607 photos (67.7%)**. Accuracy among those answers was **80.2%**. Across all photos, it correctly labeled 48 of 111 melanomas and 25 of 239 squamous cell carcinomas.

Macro-F1 gives each category equal weight and counts declines as misses.

| Test | Macro-F1 |
| :--- | ---: |
| DermLIP teacher, five folds | 0.595 |
| EfficientNet-B0, five folds | 0.568 |
| EfficientNet-B0, cross-source mean | 0.345 |

The five-fold score pools predictions across all five test folds. The cross-source score averages two tests. One trained on PAD-UFES and tested on HIBA, and the other reversed the datasets. Three training runs reused the same folds. Some related photos appeared in different splits. Treat these results as exploratory.

## Photo filter alone

| Test images | Accepted by CLIP |
| :--- | ---: |
| DDI and derm7pt lesions combined | 97.9% |
| SCIN phone photos grouped as growths | 12 / 27 |
| Everyday photos from Open Images | 0 / 1,701 |

The filter test measures which photos reach the classifier. SCIN groupings rely partly on self-reports.

Development reused some DDI test photos. One DDI photo appeared in both validation and testing. This overlap limits how well the reported acceptance rate predicts performance on new photos.

## CPU benchmark

The benchmark timed one forward pass at a time on a single thread of an Intel Xeon E5-2630 v4 with PyTorch 2.2.1. Each model ran 10 warm-up passes followed by 50 timed passes on a synthetic 224 × 224 image tensor.

| Classifier | Median time per image |
| :--- | ---: |
| ConvNeXt-Tiny baseline | 166.5 ms |
| EfficientNet-B0 (FP32) | 39.2 ms |

The timing excludes image preparation, the CLIP filter, network transfer and the iPhone interface.

## Files and verification

[model.json](model.json) records the thresholds, labels and hashes for the photo filter (351.6 MB) and classifier (16.4 MB). [Inference](infer.py) verifies each file before loading it.

The release copy of the photo filter omits build paths from its debug information. Its file hash changed. The trained weights, inference code and thresholds match the filter used for the reported results.

Each fold ran for 30 epochs. The best validation epoch in each fold determined the length of the final run, using the median across all five folds. The [figures in the app](../mobile/src/lib/model-results.json) summarize the evaluation results. The training code, data splits and checkpoints needed to reproduce the studies are not included.

The [Clear release](../README.md#run-it) includes both models in `ml/models/`. The launchers check file sizes and SHA-256 hashes before startup. For a source checkout, [supply both models locally](../backend/README.md#run-the-models).

## Sources and terms

The [code license](../LICENSE) grants no rights to the datasets or model files. The studies used cropped and resized photos and grouped some labels for analysis. Obtain data from each provider under its own terms. The source archive excludes checkpoints and patient photos.

### Datasets

| Source | Credit and terms |
| :--- | :--- |
| [PAD-UFES-20](https://data.mendeley.com/datasets/zr7vgbcyr2/1) | Pacheco et al. (2020), Mendeley Data v1. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| [HIBA](https://doi.org/10.34970/587329) | Hospital Italiano de Buenos Aires, 2019–2022 collection, ISIC Archive. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| [DDI](https://ddi-dataset.github.io/) | [Daneshjou et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC9374341/), Stanford. Individual registration for personal, noncommercial research. The agreement prohibits modification and derivative works. Redistribution requires prior written permission. |
| [MRA-MIDAS](https://doi.org/10.71718/15nz-jv40) | Melanoma Research Alliance and Stanford AIMI. [Noncommercial research access](https://aimi.stanford.edu/shared-datasets) subject to the dataset agreement. |
| [Derm7pt](https://derm.cs.sfu.ca/Download.html) | [Kawahara et al.](https://pubmed.ncbi.nlm.nih.gov/29993994/). [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/) for images and metadata. |
| [SCIN](https://github.com/google-research-datasets/scin) | [Ward et al.](https://doi.org/10.1001/jamanetworkopen.2024.46615), Google Research and Stanford Medicine. The [SCIN Data Use License](https://github.com/google-research-datasets/scin/blob/main/LICENSE) requires attribution when sharing and prohibits reidentifying or relinking participants. |
| [Open Images](https://storage.googleapis.com/openimages/web/factsfigures_v7.html#licenses) | Google annotations under CC BY 4.0. Flickr photos listed under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/). Verify the license and credit for each photo. |
| [MCR-SL](https://doi.org/10.5281/zenodo.17306338) | Castro-Fernandez et al. (2025), Zenodo v2. The record lists CC BY without a version. |
| [MILK10k](https://api.isic-archive.com/doi/milk10k/) | MILK study team. MILK10k. ISIC Archive, 2025, [doi:10.34970/648456](https://doi.org/10.34970/648456). [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Experimental two-group study only. |
| [Fitzpatrick<wbr>17k](https://github.com/mattgroh/fitzpatrick17k#licensing) | Groh et al. (2021). [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/) for their work. [Atlas Dermatológico](https://atlasdermatologico.com.br/index.jsf) and [DermaAmin](https://dermaamin.com/) retain separate photo rights. Experimental evaluation only. |

### Models

**[DermLIP](https://huggingface.co/redlessone/DermLIP_ViT-B-16)** by Yan et al. supplied the teacher targets. The [maintainer](https://huggingface.co/redlessone/DermLIP_ViT-B-16/discussions/2) specifies CC BY-NC 4.0 for the weights. The access page also lists CC BY-NC-ND 4.0. Confirm the applicable terms before further use.

**[CLIP ViT-B/32](https://proceedings.mlr.press/v139/radford21a.html)** by Radford et al. supplies the photo filter’s image encoder. The [timm model card](https://huggingface.co/timm/vit_base_patch32_clip_224.openai) lists [Apache 2.0](../licenses/Apache-2.0.txt) for the weights. The [CLIP and OpenCLIP notices](../licenses/CLIP-NOTICE.txt) describe Clear’s changes and include both MIT notices for the code.

**[EfficientNet-B0](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.efficientnet_b0.html)** started from Torchvision’s ImageNet-1K V1 weights. [Pretrained weights](https://docs.pytorch.org/vision/stable/models.html) can have separate terms. The [MedSigLIP](https://developers.google.com/health-ai-developer-foundations/terms) comparison used separate research terms.

The photo filter uses a frozen CLIP image encoder and a layer trained on lesion and unsupported examples, including DDI and clinical MRA-MIDAS photos. The classifier learned from human labels and DermLIP scores. DermLIP itself is not needed to run Clear. The application of the source terms to the resulting weights remains unresolved. Check the applicable agreements before redistributing or hosting them.
