# Distribute to Firebase testers

Use this guide to share a secret-free ARM64 debug build with invited testers via Firebase App Distribution.

This task is not a public release. It clears developer OpenCode environment variables, builds with the normal Galicia map bundle, and uploads only the separate ARM64 split APK (never a universal APK or probe APK). Do not run another Android build concurrently.

## 1. Configure Firebase registration

1. Register `com.frangonf.correplatano` in a personal Firebase project on the Spark plan and enable **App Distribution**.
2. Download `google-services.json` and save it at `firebase/google-services.json` (Git-ignored; used only to resolve the upload destination).

## 2. Sign in with the Firebase CLI

To add an account without changing your system default login (for example, on a remote host):

```bash
mise exec firebase@15.34.1 -- firebase login:add --no-localhost you@example.com
```

Complete the browser sign-in flow.

## 3. Build and upload to testers

Pass the Firebase account and recipients explicitly (or store them in a Git-ignored `.env.firebase` file):

```sh
CORRE_PLATANO_FIREBASE_ACCOUNT=you@example.com \
CORRE_PLATANO_FIREBASE_TESTERS=you@example.com \
  mise run distribute:android
```

You can also specify `CORRE_PLATANO_FIREBASE_GROUPS` for comma-separated tester group aliases. Release notes automatically include the Git revision and APK SHA-256. Keep the same debug signing key across uploads so testers can install updates in place.
