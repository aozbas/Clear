# Clear backend

<p align="center"><b>Send one photo. Get six scores or a reason the scan stopped.</b></p>

FastAPI processes each upload in memory and saves neither the image nor the response. The [iPhone app](../mobile/README.md) manages History. Clear is for education and cannot diagnose or rule out disease.

## Run the models

For an iPhone, use the [Windows, macOS or Linux launcher](../README.md#run-it). All three run the trained photo filter and classifier. The [mobile guide](../mobile/README.md#manual-setup) covers manual setup.

For a source checkout, install the matching [model files](#model-files) first. The full release already includes them.

For the API alone on a Mac, run `./Start-Clear.command --install-only` from the project root. Apple silicon uses native PyPI wheels. Intel Macs use the same pinned CPU packages from conda-forge. To start the API on the Mac only, run the following in Terminal.

```sh
arch=$(uname -m)
if [ "$arch" = x86_64 ] && [ "$(sysctl -in sysctl.proc_translated)" != 1 ]; then
    arch=x64
else
    arch=arm64
fi
"$HOME/.local/share/clear/venv-$arch/bin/python" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --no-access-log --no-server-header
```

For the API alone on Windows or Linux, run these commands from the project root in a Python 3.13 virtual environment. Stop if any command fails.

```sh
python -m pip install -r backend/requirements.txt
python -B scripts/install_models.py
python -m pip install --index-url https://download.pytorch.org/whl/cpu -r backend/requirements-model.txt
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --no-access-log --no-server-header
```

### Model files

From a source checkout with the backend dependencies installed, point the [installer](../scripts/install_models.py) at the [full release](../README.md#run-it). Replace the example path with the location of the downloaded archive.

```sh
python -B scripts/install_models.py --archive "/path/to/Clear-1.0.0.zip"
```

The installer reads only the two expected model files. It checks sizes and SHA-256 hashes against the [manifest](../ml/model.json) before installing missing files. Run it without `--archive` to verify an existing installation. Move any mismatched file aside before retrying. Restart the backend after replacing either file because it keeps loaded models in memory.

Clear looks in `Clear_DATA_DIR/models/` (by default `../Clear-data/models/`), then `ml/models/`. On Windows, it also checks `%LOCALAPPDATA%\Clear\models` if `Clear_DATA_DIR` is unset. Missing models go into the Windows cache in that case, or the data directory’s `models/` folder otherwise.

Upgrading on a case-sensitive filesystem? Clear still recognizes the original all-caps variable and folder prefix. If both spellings exist, the new spelling takes precedence.

### Configuration

Set [API options](app/config.py) in the environment or create `backend/.env` from [the example](.env.example). `MODEL_PATH` overrides the classifier path and resolves relative to the repo root. `MODEL_VERSION` and `MIN_PREDICTION_CONFIDENCE` default to the [manifest](../ml/model.json) values. Use explicit, comma-separated entries for `ALLOWED_HOSTS` and `CORS_ORIGINS`.

## Try the API

Open a second terminal at the project root. For the standalone API, use `127.0.0.1` as shown. If you used a phone launcher, replace `127.0.0.1` in both commands with the LAN address it displayed. Keep port `8000`. In Windows PowerShell, use `curl.exe` in place of `curl`.

```sh
curl http://127.0.0.1:8000/ready
curl -H "Content-Type: image/png" --data-binary "@mobile/assets/icon.png" http://127.0.0.1:8000/predictions/demo
```

In the first response, `"mode": "model"` and `"status": "ready"` mean both model files passed the size and SHA-256 checks. The API verifies the files without loading or running either model.

The second request sends the bundled app icon. Expect `unsupported_image`. Either model can reject an image, and the response does not say which one did. The classifier runs only if the photo filter accepts the image.

To stop the standalone API, press Ctrl+C in the server terminal.

## Request and response

`POST /predictions/demo` accepts raw JPEG or PNG bytes with a matching `image/jpeg` or `image/png` content type. The default limits are 8 MiB and 25 million pixels.

The classifier [checks its seventh output](../ml/decision.py) for unsupported images. A score of 0.50 or higher stops the scan. Otherwise, Clear drops that output and normalizes the six category scores to sum to 1.

All four outcomes use HTTP 200. A `classification_available` response includes the top label, its score and all six category scores.

| Decline reason | Trigger |
| :--- | :--- |
| `poor_image_quality` | A side under 64 pixels or too little detail |
| `unsupported_image` | The input failed a model check |
| `classifier_uncertain` | Highest normalized score below the display threshold (0.60 by default) |

On a decline, `should_retry` is true and `label`, `model_score` and `class_scores` are null. [Scores](app/models/predictions.py) do not measure the chance of disease.

| HTTP error | Cause |
| :--- | :--- |
| 400 | Invalid upload request or interrupted transfer |
| 413 | Byte or pixel limit exceeded |
| 415 | Unsupported, mismatched, transparent or malformed image |
| 500 | Other prediction failure |
| 503 | Busy worker, missing model file or missing dependency |
| 504 | Prediction timeout |

`GET /health` returns `{"status":"ok"}`. `GET /ready` returns 503 if either model file fails verification.

## Optional mock server

To test the API without PyTorch or model files, stop the model server and run the following commands from the project root in a Python 3.13 virtual environment.

```sh
python -m pip install -r backend/requirements.txt
python -m backend.mock_server
```

The [mock server](mock_server.py) checks image quality and cycles through scripted answers. The first three accepted uploads return a Nevus example, `classifier_uncertain` and `unsupported_image`. Every prediction includes `"mode": "mock"`. In this mode, `/ready` skips the model checks.

Set `MOCK_OUTCOME=uncertain` to repeat the second response. `MOCK_DELAY_SECONDS` defaults to 1.5. For the phone, see [optional mock mode](../mobile/README.md#optional-mock-mode).

## Checks

The API and installer tests run without checkpoints or PyTorch.

```sh
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
python -m ruff check backend ml scripts
python -m ruff format --check backend ml scripts
python -m unittest discover -s backend/tests
python -m unittest scripts.test_phone_dependencies scripts.test_install_models
```

On macOS and Linux, also check service supervision and the launcher from the project root. Use your installed Python environment. Run `bash scripts/test_linux_tools.sh` on Linux for its runtime checks.

```sh
python -m unittest scripts.test_phone_services scripts.test_macos_network
bash scripts/test_macos_tools.sh
bash scripts/test_phone_launcher.sh
```

Run the API tests in the Docker CPU image.

```sh
docker build -f backend/Dockerfile -t clear-backend:ci .
docker run --rm clear-backend:ci python -m unittest discover -s backend/tests
```

To serve predictions, publish port 8000 to localhost, mount the data directory read-only and set `Clear_DATA_DIR` to the mount path inside the container.
