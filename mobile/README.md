# Clear mobile

<p align="center"><b>Run the app on your iPhone and the models on Windows, macOS or Linux.</b></p>

Take a photo or choose one from your library. The React Native app sends a copy to the [backend](../backend/README.md) on your computer. A scan can return six scores or explain why the app declined the photo.

> [!WARNING]
> Clear sends photos over **unencrypted HTTP**. Use only non-sensitive samples on a trusted network. Clear cannot diagnose or rule out disease.

Install [Expo Go](https://apps.apple.com/app/expo-go/id982107779) for SDK 58 on an iPhone running **iOS 16.4 or later**.

## Run on macOS

The [Clear release](../README.md#run-it) supports Apple silicon and Intel Macs running macOS 14 or later. Extract it in Finder, open `Clear` and double-click **Start-Clear.command**. Keep the Terminal window open. Complete Expo sign-in in the browser on your Mac, then scan the QR code on your iPhone. Press **Control+C** in Terminal to stop both services.

If macOS asks you to verify the launcher, check that you downloaded it from the [Clear release](../README.md#run-it). The script is unsigned. Review [Apple’s guidance for opening downloaded software](https://support.apple.com/en-us/102445) before approving it. Allow local network access on your trusted network when prompted.

The launcher sets up native Python 3.13 and Node.js 22, verifies downloaded tools and keeps its environments under `~/.local/share/clear`. Apple silicon uses PyPI wheels. Intel Macs use micromamba to install the matching conda-forge CPU builds. Both run the same trained models. No Homebrew, Xcode or system Python changes are required.

## Run on Linux

Extract the [Clear release](../README.md#run-it) into your home folder on an x86-64 Linux desktop with **glibc 2.28 or later**. Open `Clear` and double-click **Start Clear** (`Start-Clear.desktop`). Your desktop may ask you to mark the launcher executable or choose **Allow Launching**. You can also open a terminal in `Clear` and run the same setup with `bash ./start-clear.sh`.

The [launcher](../start-clear.sh) uses Bash, `flock`, GNU core utilities, `tar`, gzip and either curl or wget. It reuses Python 3.13 and Node.js 22.13+ (22.x) with npm when available. It downloads missing runtimes, verifies their SHA-256 hashes and installs them alongside the Python environment under `~/.local/share/clear` (or `$XDG_DATA_HOME/clear`). App packages go in `mobile/node_modules`. No sudo or shell profile edits are needed.

Complete Expo sign-in in a browser on the same PC. The launcher passes the API address directly to Expo, runs both services in one terminal and prints the QR code. Press **Ctrl+C** there to stop both.

## Run on Windows

Extract the [Clear release](../README.md#run-it) and double-click `Start-Clear.cmd`. The launcher reuses standard x64 CPython 3.13 and a compatible Node.js installation with npm. If either is missing, it verifies and extracts its own copy under `%LOCALAPPDATA%\Clear\tools`. Backend packages live in `%LOCALAPPDATA%\Clear\phone-backend-venv` and app packages in `mobile/node_modules`. The launcher sets `EXPO_PUBLIC_API_URL` in `mobile/.env`. Close both Clear windows to stop.

## Open Clear on your iPhone

Use the [same free Expo account](https://docs.expo.dev/troubleshooting/expo-go-sign-in-required/) on your computer and in Expo Go on your iPhone. Scan the QR code with Camera, allow local network access and tap **Acknowledge** after reading the notice. The result sheet shows **Experimental result** with six scores or explains why Clear withheld them.

<p align="center">
  <img src="../docs/media/hero.png" width="510" alt="The camera guide in Scan and the privacy, model and History controls in About">
  <br>
  <sub>Illustration of the Scan and About screens.</sub>
</p>

## Run from source

Git clones and GitHub’s **Code → Download ZIP** archive omit the models. Copy the entire `ml/models/` folder from the [Clear release](../README.md#run-it) into your checkout or use the [model installer](../backend/README.md#model-files). The [filenames and hashes](../ml/model.json) must match. Then use the launcher for your system.

Use separate extractions if you switch operating systems. Each system needs its own native packages in `mobile/node_modules`.

## Manual setup

On macOS or Linux, open Terminal in the extracted `Clear` folder. Run `bash ./start-clear.sh --setup-only` to install dependencies and check your network and both models. Run it again without the flag to launch. To install packages before joining the phone’s network, use `--install-only` instead.

For manual startup in two Windows terminals, install [Python 3.13](https://www.python.org/downloads/windows/) (standard x64 build) and [Node.js 22](https://nodejs.org/en/download) (22.13 or later) with npm.

Connect both devices to a trusted network marked **Private** on Windows. Run `ipconfig` on the PC and find the IPv4 address of the Wi-Fi or Ethernet adapter that reaches your phone. Replace `192.168.1.42` below with that address in both windows.

**First PowerShell window** — From the repo root, start the backend. The helper creates the Python environment, installs CPU packages, checks the models and listens on port 8000. Wait for the server to start. See [model setup](../backend/README.md#model-files) if either file is missing.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\backend\run_for_phone.ps1 -LanIp 192.168.1.42
```

The backend also has [standalone Python instructions](../backend/README.md#run-the-models) for PC-only use.

**Second PowerShell window** — From the repo root, start Expo. Skip `npm.cmd ci` on later runs unless packages changed. Skip `npx.cmd expo login` if you are already signed in.

```powershell
cd mobile
npm.cmd ci --include=dev --include=optional
$env:EXPO_NO_TELEMETRY = "1"
npx.cmd expo login
$env:REACT_NATIVE_PACKAGER_HOSTNAME = "192.168.1.42"
$env:EXPO_PUBLIC_API_URL = "http://192.168.1.42:8000"
npm.cmd start
```

**On your iPhone**, sign in to Expo Go with the same account. Scan the QR code with Camera or type the Expo address (for example `exp://192.168.1.42:8081`) into Safari. Accept the local network prompt. The `http://` address on port 8000 is for API requests. To stop, press Ctrl+C in both terminals and close Expo Go.

## Connection checks

- **Expo offline mode.** Expo Go on iPhone needs an online account check, even if you already signed in. To allow it for one launch on macOS or Linux, run `EXPO_OFFLINE=0 bash ./start-clear.sh` in the Clear folder. On Windows, open a new PowerShell window there, run `$env:EXPO_OFFLINE = '0'`, then run `.\Start-Clear.cmd`. Close that PowerShell window when you finish.
- **Connection timed out.** Open `http://192.168.1.42:8000/health` in iPhone Safari with your computer’s address. Look for `ok`. Check that the firewall allows the phone to reach Python on TCP 8000 and Node on TCP 8081 on the trusted network. Expo can listen on all adapters. If Wi-Fi isolates devices, connect the computer to the iPhone’s Personal Hotspot and restart Clear.
- **Wrong network.** Select your Wi-Fi or Ethernet address with `bash ./start-clear.sh --lan-ip 192.168.1.42` on macOS or Linux, or `.\Start-Clear.cmd -LanIp 192.168.1.42` on Windows. The phone’s `localhost` points to the phone.
- **Missing DLL while loading PyTorch.** Install Microsoft’s [Visual C++ x64 runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe) and retry.
- **Setup check.** After installation, run `bash ./start-clear.sh --validate-only` on macOS or Linux, or `.\Start-Clear.cmd -ValidateOnly` on Windows. Both check the installation without downloading, signing in or starting either service.

## What stays on the phone

The app [converts the photo](src/lib/image.ts) to a JPEG without location metadata before upload. The server saves neither the image nor the response.

The Windows, macOS and Linux launchers disable optional Expo CLI telemetry. When you’re signed in, Expo CLI still sends session details to Expo so the project can appear in Expo Go. These include the project name, your computer’s hostname, the development server’s LAN URL and any installation IDs for devices that recently opened the project. These session updates contain no photos or scan results.

**History** automatically saves labeled model results and small previews. It skips declined scans. iCloud Backup can include labels and scores but excludes the preview cache. Delete individual results in **History** or use **About → Delete All Saved Results**.

## Tests

### Optional mock mode

To test the interface without loading the models, close both Clear windows and run `.\Start-Clear.cmd -Mock` in PowerShell from the project folder. The app still sends photos to the PC for image checks. The [mock server](../backend/README.md#optional-mock-server) returns scripted answers, marked **Simulated result**. The app never saves them to History.

To return to the models, close both windows and double-click `Start-Clear.cmd`.

### Automated checks

Run the type, formatting, logic and UI checks from `mobile/`.

```sh
npm run typecheck
npm run format:check
npm test
```
