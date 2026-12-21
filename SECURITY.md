# Clear security policy

## Report a security or privacy issue

**Keep the details private.** This includes unexpected photo uploads, saved previews that persist after deletion and problems with the launchers or model file checks.

1. Open the repository’s [Security tab](https://github.com/aozbas/Clear/security). If **Report a vulnerability** is available, use it to submit a private report.
2. If the option is unavailable, [open an issue](https://github.com/aozbas/Clear/issues/new) titled **Private contact request**. Limit the message to a request for a private channel.

   > @aozbas, could you provide a private channel for a security report?

Wait for a private channel before sharing details. In private, include the Clear version, affected platform, observed behavior, possible impact and steps to reproduce with synthetic data. Omit personal photos, medical information, credentials, local addresses and raw logs.

## Run Clear safely

- Use only non-sensitive samples on a trusted network. Taking or selecting a photo automatically sends a JPEG to your computer over unencrypted HTTP.
- Keep the API (port 8000) and Expo (port 8081) off the public internet. Expo can listen on all network adapters. Stop both services when you finish.
- History saves labeled results and small previews on the iPhone. iCloud Backup may include labels and scores. Use **About → Delete All Saved Results** to clear local History.

See the [mobile guide](mobile/README.md) for network setup and the [backend guide](backend/README.md) for model verification.
