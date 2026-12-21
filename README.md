<div align="center">

<img src="docs/media/app-icon.png" width="82" alt="Clear app icon">

# Clear

[![CI](https://github.com/aozbas/Clear/actions/workflows/ci.yml/badge.svg?branch=release&event=push)](https://github.com/aozbas/Clear/actions/workflows/ci.yml?query=branch%3Arelease+event%3Apush)
[![Code license: MIT](docs/media/license.svg)](LICENSE)

**Explore skin lesion classification on your iPhone.**<br>Two PyTorch models run on your computer. No GPU or API key required.

<picture>
  <source media="(max-width: 600px)" srcset="docs/media/walkthrough-mobile.png">
  <img src="docs/media/walkthrough.png" width="100%" alt="Four iPhone mockups showing Scan, a fictional 97% Nevus result, six ranked scores and the same entry in History">
</picture>

<sub>These mockups use synthetic images and fictional scores. The 97% Nevus example illustrates the interface. It does not measure accuracy or medical risk.</sub>

</div>

> [!IMPORTANT]
> Clear is for education only. It cannot diagnose or rule out disease. See the [phone study and model limitations](ml/README.md#phone-study).

## Run it

Your iPhone needs **iOS 16.4 or later** to run [Expo Go](https://apps.apple.com/app/expo-go/id982107779) for SDK 58.

**[Download Clear 1.0.0](https://github.com/aozbas/Clear/releases/latest)** · 230 MB · Windows, macOS and Linux

Under **Assets**, choose `Clear-1.0.0.zip` and extract the entire `Clear` folder. This ZIP includes both trained models. GitHub’s automatic source archives omit them.

| Computer | Open |
| :--- | :--- |
| [Windows x64](mobile/README.md#run-on-windows) | `Start-Clear.cmd` |
| [macOS 14 or later, Apple silicon or Intel](mobile/README.md#run-on-macos) | `Start-Clear.command` |
| [Linux x86-64, glibc 2.28 or later](mobile/README.md#run-on-linux) | `Start-Clear.desktop` |

1. Connect the computer and iPhone to the same trusted Wi-Fi, or connect the computer to the iPhone’s Personal Hotspot. On Windows, set the trusted network to **Private**.
2. Open the launcher and keep internet access on for the Expo sign-in check. First launch also installs any missing tools and packages. The launcher checks both [model hashes](ml/model.json) before starting.
3. Sign in with the same [free Expo account](https://expo.dev/signup) on your computer and in Expo Go on your iPhone. Scan the QR code with Camera and allow local network access.

Use **only non-sensitive samples**. Taking or selecting a photo automatically sends a JPEG to your computer over unencrypted HTTP. To stop Clear, close both Clear windows on Windows or press **Control+C** in Terminal on macOS or Linux.

[Connection help](mobile/README.md#connection-checks) · [Run from source](mobile/README.md#run-from-source) · [Try the API](backend/README.md#try-the-api)

<details>
<summary>Verify the download or update Clear</summary>

Save `Clear-1.0.0.zip.sha256` from **Assets** in the same folder as the ZIP. Run the command for your computer in that folder before extracting the ZIP.

**Windows PowerShell** should print `True`.

```powershell
$expected = (Get-Content .\Clear-1.0.0.zip.sha256).Split(' ')[0]
(Get-FileHash .\Clear-1.0.0.zip -Algorithm SHA256).Hash -eq $expected
```

**macOS** and **Linux** should print the filename followed by `OK`.

| System | Command |
| --- | --- |
| macOS | `shasum -a 256 -c Clear-1.0.0.zip.sha256` |
| Linux | `sha256sum -c Clear-1.0.0.zip.sha256` |

If the check fails, stop and download both files again from the [same release](https://github.com/aozbas/Clear/releases/tag/v1.0.0).

**Updating from an earlier version?** Stop both services, extract the new ZIP into a fresh folder and start its launcher. Scan the new QR code in Expo Go. Leave the old folder intact until the new version starts. History lives on the phone.

</details>

## From Scan to History

**Scan** guides you to center one spot. Pinch to zoom, tap to refocus or pick a sample from the photo library. Expand the result sheet to compare all six scores. Clear shows small positive scores as `<1%` and scores that would round up to 100% as `>99%`. When Clear declines a photo, the sheet explains why and offers another try.

**History** keeps labeled results on the iPhone. Tap a card to reopen the preview, date and original scores. If iOS clears a preview, the scores stay available. Press and hold to delete one result, or tap **Select** to remove several. Clear asks you to confirm before deleting. Declined scans and simulated results stay out of History.

<details>
<summary>See a saved result</summary>

<p align="center">
  <img src="docs/media/saved.png" width="560" alt="Illustrative History cards and an open saved result with its preview, score, timestamp and delete control">
  <br>
  <sub>Illustrative History entries using synthetic images and fictional scores.</sub>
</p>

</details>

**About** explains the model study, photo handling and limitations. Use **Delete All Saved Results** there to clear History. VoiceOver reads the top category and score together. Reduce Motion skips the score animation.

## What runs where

```mermaid
sequenceDiagram
    accTitle: How a scan reaches History
    accDescr: The iPhone sends a JPEG to FastAPI on your computer. CLIP filters the photo before EfficientNet scores it. Only labeled results go into History on the phone.
    participant App as iPhone
    box Your computer
        participant API as FastAPI
        participant Filter as CLIP
        participant Model as EfficientNet-B0
    end
    App->>API: Send JPEG
    API->>Filter: Check validated crop
    Filter-->>API: Accept or decline
    opt Photo accepted
        API->>Model: Score the same crop
        Model-->>API: Scores or rejection
    end
    API-->>App: Six scores or a reason for declining
    opt Labeled result
        App->>App: Save to History
    end
```

- **[iPhone](mobile/README.md)** · The React Native app removes location metadata before upload. iCloud Backup can include saved labels and scores. The preview cache is excluded and iOS may clear it to free space.
- **[Your computer](backend/README.md)** · FastAPI checks image size and detail in memory. The server saves neither the photo nor the response. Both models run on the CPU.
- **[Expo CLI](mobile/README.md#what-stays-on-the-phone)** · The launchers disable optional telemetry. The signed-in CLI still sends Expo session details such as the computer name, LAN address and recent device installation IDs. Those updates contain no photos or scan results.

## How the models work

A filter built on **CLIP ViT-B/32** checks whether the photo resembles the images the classifier was trained to handle. **EfficientNet-B0** then scores six categories on the same 224 × 224 center crop. It can also reject unsupported inputs. By default, Clear shows scores only if both checks pass and the highest category score reaches **0.60**.

The 16.4 MB classifier learned from clinical labels and a larger DermLIP model’s scores through knowledge distillation. In a [single-thread CPU benchmark](ml/README.md#cpu-benchmark), the classifier alone took 39.2 ms per image at the median, compared with 166.5 ms for the ConvNeXt-Tiny baseline. The benchmark excludes the photo filter, network and interface.

### What limited development

The classifier trained on **2,607 clinical photos** from two sources. PAD-UFES-20 contributed 2,298 and HIBA contributed 309. Only 111 photos showed melanoma. That left few examples of how the same condition can look across people, cameras and lighting.

The classifier’s pooled five-fold macro-F1 was **0.568**. When training used one source and testing used the other, the mean across both directions was **0.345**. The [evaluation and limitations](ml/README.md#what-the-data-can-tell-us) explain the splits, unanswered cases and what remains unknown on everyday phone photos.

## Contributing

Clear runs locally today. If there’s enough interest, I’ll consider hosting a demo. [Tell me what would help](https://github.com/aozbas/Clear/issues/new?template=feature_request.yml&title=Hosted%20demo) without sharing photos or medical information.

The [contributing guide](CONTRIBUTING.md) covers setup, [where to make a change](CONTRIBUTING.md#where-to-make-a-change), tests and pull requests. Follow the [security policy](SECURITY.md) to report a security or privacy problem privately.

## License

The [MIT License](LICENSE) covers Clear’s original code and documentation text. The app icon, preview artwork, datasets, annotations, model weights and third-party materials have [separate terms](ml/README.md#sources-and-terms).

The release ZIP includes the [Apache 2.0 license](licenses/Apache-2.0.txt) for the CLIP image encoder weights and the [CLIP and OpenCLIP notices](licenses/CLIP-NOTICE.txt).
