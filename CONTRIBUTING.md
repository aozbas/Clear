# Contributing to CLEAR

You can help by testing setup on a new computer, improving accessibility, fixing a bug or clarifying the guides.

## Start a discussion

Search [GitHub Issues](https://github.com/aozbas/CLEAR/issues) before opening a new issue.

- **Bug reports** should include the CLEAR version, operating system, steps to reproduce, expected behavior and what happened. For phone issues, include the iOS and Expo Go versions.
- **Feature requests** should describe what you want to do and where you get stuck. If you’d use a hosted demo, explain what makes local setup difficult for you.
- **Security or privacy concerns** go through the [private reporting process](SECURITY.md).

Use synthetic images for examples and tests. Keep personal photos, medical data, credentials, raw logs, `.env` files and model weights out of issues and pull requests.

## Run the checks

Run the checks for the areas you changed. These tests need no trained models or patient data.

For the API and installer, use a Python 3.13 virtual environment at the project root.

```sh
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
python -m ruff check backend ml scripts
python -m ruff format --check backend ml scripts
python -m unittest discover -s backend/tests
python -m unittest scripts.test_phone_dependencies scripts.test_install_models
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

[CI](.github/workflows/ci.yml) checks the API, Linux and Windows launchers, Docker image and mobile app. The [macOS setup workflow](.github/workflows/macos.yml) runs manually.
