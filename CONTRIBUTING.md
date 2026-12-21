# Contributing to Clear

You can help by testing setup on a new computer, improving accessibility, fixing a bug or clarifying the guides.

## Start a discussion

Search [GitHub Issues](https://github.com/aozbas/Clear/issues) before opening a new issue.

- [Report a bug](https://github.com/aozbas/Clear/issues/new?template=bug_report.yml) with steps to reproduce it and what you expected to happen.
- [Suggest a feature](https://github.com/aozbas/Clear/issues/new?template=feature_request.yml) or explain how a hosted demo would help.
- **Security or privacy concerns** go through the [private reporting process](SECURITY.md).

Use synthetic images for examples and tests. Keep personal photos, medical data, credentials, raw logs, `.env` files and model weights out of issues and pull requests.

## Where to make a change

| Area | Start here |
| --- | --- |
| Launchers | [Windows](scripts/start_clear.ps1) and [macOS or Linux](start-clear.sh) set up dependencies and start both services. |
| Scan | [Scan controls](mobile/src/hooks/use-scan.ts) coordinate [JPEG preparation](mobile/src/lib/image.ts) and [upload](mobile/src/lib/api.ts). |
| Predictions | The [API route](backend/app/routers/predictions.py) checks uploads and applies the display threshold. Keep the [response schema](backend/app/models/predictions.py) and [app validator](mobile/src/lib/prediction.ts) in sync. |
| Models | [Inference](ml/infer.py) runs the filter and classifier. The [manifest](ml/model.json) defines the labels, thresholds and file hashes. |
| History | [History rules](mobile/src/lib/history.ts) handle saves and deletions. The [storage layer](mobile/src/lib/history-storage.ts) manages the index and preview files. |

## Run the checks

Run the checks for the areas you changed. These tests need no trained models or patient data.

For the API and installer, use a Python 3.13 virtual environment at the project root.

```sh
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
python -m ruff check backend ml scripts
python -m ruff format --check backend ml scripts
python -m unittest discover -s backend/tests
python -m unittest scripts.test_phone_dependencies scripts.test_install_models
python -m unittest scripts.test_check_documented_results scripts.test_verify_release
python scripts/check_documented_results.py
python scripts/verify_release.py
```

For the iPhone app, use Node.js 22.13 or later in the 22.x series. Start at the project root.

```sh
cd mobile
npm ci --include=dev --include=optional
npm run typecheck
npm run format:check
npm test
```

The [backend guide](backend/README.md#checks) covers launcher and Docker checks. The [mobile guide](mobile/README.md) explains how to test on an iPhone.

## Open a pull request

Branch from `release` and target `release` in your pull request. Keep the change focused, add a regression test for bug fixes and update any affected instructions. Describe the change, list the checks you ran and mention any platforms you couldn’t test.

[CI](.github/workflows/ci.yml) tests the API, Linux and Windows launchers, Docker image and mobile app. It also exports the iOS bundle and compares the figures in both READMEs with the [app’s study results](mobile/src/lib/model-results.json). The [macOS setup workflow](.github/workflows/macos.yml) runs manually.

The Docker job checks dependency compatibility and the installed setuptools version. It runs pip-audit on the packages in the built image, including indirect dependencies. Review any audit warnings in that job and in **Mobile advisories** before a release.

## Verify a release

The [release check](scripts/verify_release.py) reads committed files from Git. Without a ZIP it checks version information at `HEAD`. To verify a full download, run this from a clone with the matching tag available.

```sh
python scripts/verify_release.py --ref v1.0.0 --archive ../Clear-1.0.0.zip
```

The check compares each file and its permissions with the tag, accounts for Windows line endings and verifies both models against the [manifest](ml/model.json). It never loads the models. Maintainers can append `--write-checksum` to create the `.zip.sha256` file beside the verified archive. Attach both files to the release. The [release workflow](.github/workflows/release.yml) checks the downloads when a release is published or when run manually.
