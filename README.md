# CLEAR

<p align="center">
  <img src="docs/media/hero.png" alt="CLEAR on iPhone, showing the circular camera guide in Scan and the privacy, model and history controls in About" width="540">
</p>

<p align="center"><b>Frame a spot on your iPhone. Run two trained models on your computer.</b></p>

CLEAR is an iPhone app for exploring skin lesion classification. Take a photo and a sheet slides up over the image with six ranked scores or an explanation of why CLEAR withheld them. Both models run locally on Windows, macOS or Linux. No GPU or inference API key required.

**[Download CLEAR 1.0.0](../../releases/download/v1.0.0/CLEAR-1.0.0.zip)** · 227 MB · Includes both trained models

> [!IMPORTANT]
> CLEAR is for education. It cannot diagnose or rule out disease. Scores do not measure medical risk. Never use CLEAR to make medical decisions.

## What it does

- **Frame one spot.** Center it in the circle, pinch to zoom and tap to refocus. You can also pick a sample from your photo library.
- **See all six scores.** The top score counts up as the bars fill in. Compare the full distribution without leaving the photo.
- **Retake a photo.** If the image is too small, lacks detail or falls outside the models’ scope, tap **Try Again** to return to the camera.
- **Revisit a scan.** Open a History card to see the date, preview and original scores. Press and hold to remove one result or select several at once.
- **Use iOS accessibility settings.** VoiceOver reads the top category and score together. Reduce Motion skips the animation. Reduce Transparency makes the camera controls solid.

## How it works

The [React Native app](mobile/README.md) removes location metadata and sends a JPEG to [FastAPI](backend/README.md) on your computer. The server checks image size and detail. Two PyTorch models then work from the same **224 × 224** center crop on the CPU.

1. **CLIP ViT-B/32** screens the image. A filter trained on CLIP features decides whether the photo reaches the classifier.
2. **EfficientNet-B0** scores actinic keratosis, basal cell carcinoma, melanoma, nevus, squamous cell carcinoma and seborrheic keratosis. A seventh output lets it reject unsupported inputs.

By default, CLEAR withholds all labels and scores if either model rejects the photo or the top score falls below **0.60**. See the [phone study](ml/README.md#phone-study) and [classifier evaluation](ml/README.md#classifier-alone) for results and limitations.

### Where photos go

Taking or selecting a photo starts the upload automatically. Use only **non-sensitive samples on a trusted network**. The connection uses unencrypted HTTP. The server processes the image in memory and saves neither the photo nor the response.

History keeps labeled results and small previews on the iPhone. iCloud Backup can include labels and scores but excludes the preview cache. To clear History, open **About → Delete All Saved Results**.

## Run it

Extract the full download above and open the `CLEAR` folder. Choose the launcher for your computer.

| Computer | Double-click |
| :--- | :--- |
| [Windows x64](mobile/README.md#run-on-windows) | `Start-CLEAR.cmd` |
| [macOS 14 or later, Apple silicon or Intel](mobile/README.md#run-on-macos) | `Start-CLEAR.command` |
| [Linux x86-64 with glibc](mobile/README.md#run-on-linux) | `Start-CLEAR.desktop` |

1. Connect both devices to the same trusted Wi-Fi or connect the computer to your iPhone’s Personal Hotspot. On Windows, set the network to **Private**.
2. Double-click the launcher. First launch needs internet access and takes a few minutes to set up Python, Node.js and the app packages. CLEAR verifies both [model hashes](ml/model.json) before starting.
3. Sign in with the same [free Expo account](https://expo.dev/signup) on your computer and in [Expo Go](https://expo.dev/go) on your iPhone (SDK 58). Scan the QR code with Camera and allow local network access.

Press **Control+C** in Terminal on macOS or Linux to stop CLEAR. On Windows, close both CLEAR windows.

[Connection help](mobile/README.md#connection-checks) · [Run from source](mobile/README.md#run-from-source) · [Try the API](backend/README.md#try-the-api)

## How it was built

The classifier fits in **16.4 MB**. During training, EfficientNet-B0 learned from the reference label and a larger model’s scores for each of **2,607 clinical photos** from PAD-UFES and HIBA. This technique, called knowledge distillation, lets CLEAR run without the larger DermLIP model.

In a [single-thread CPU benchmark](ml/README.md#cpu-benchmark), EfficientNet-B0 took **39.2 ms** per image at the median, down from 166.5 ms for the ConvNeXt-Tiny baseline. That’s **76% less time** for the classifier alone. The timing excludes the photo filter, network transfer and interface.

## License

The [MIT License](LICENSE) covers CLEAR’s original code and documentation text. The app icon, preview artwork, datasets, annotations, model weights and third-party materials have separate terms. Check the [sources and terms](ml/README.md#sources-and-terms) before redistribution.
