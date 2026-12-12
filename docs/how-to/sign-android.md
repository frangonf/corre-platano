# Sign and recover an Android personal release

Use the [Android setup](set-up-android-and-avd.md) and initialize the native project first. Neither task installs the app, sends a file to testers or publishes to a store.

## Rehearse locally

Run `mise run release:android:rehearse`. The task builds the ARM64 release, checks the packaged manifest, ABI, map assets and filenames, signs with a temporary key, verifies the signature and alignment, then removes the temporary key and signed APK. The unsigned Gradle output remains. A rehearsal cannot establish owner key recovery or upgrade compatibility.

## Keep the signing identity

For the first personal release, use a dedicated signing key outside the checkout. If one already exists, recover that same key. Creating a replacement with the same alias does not preserve the signing identity. For a new installation you can generate one with interactive prompts.

```sh
umask 077
mkdir -p "$HOME/.local/share/correplatano-release"
export CORRE_PLATANO_RELEASE_KEYSTORE="$HOME/.local/share/correplatano-release/owner.p12"
export CORRE_PLATANO_RELEASE_ALIAS=owner
mise exec -- keytool -genkeypair -storetype PKCS12 -keyalg RSA -keysize 3072 -validity 12000 -keystore "$CORRE_PLATANO_RELEASE_KEYSTORE" -alias "$CORRE_PLATANO_RELEASE_ALIAS"
mise exec -- keytool -list -v -keystore "$CORRE_PLATANO_RELEASE_KEYSTORE" -alias "$CORRE_PLATANO_RELEASE_ALIAS"
```

Record the SHA-256 certificate fingerprint independently. Set `CORRE_PLATANO_RELEASE_CERT_SHA256` to that value. Keep two encrypted offline copies of the keystore and store the password separately. Test a recovered copy by checking the alias and certificate against that record and signing a candidate with the recovered copy. Never put passwords in arguments, the repo, release notes or issue trackers.

## Verify an upgrade

Keep the [review candidate](../../specs/TODO.md#current-snapshot) pinned. If a signed upgrade needs a version change, record a separate candidate SHA and repeat the checks. The frozen schema is 13. Keep the matching old app and pre-upgrade backup for recovery.

1. [Back up the library](export-and-restore.md) and verify the backup on a clean test installation before changing the device. A debug installation normally has another signer. Do not uninstall a populated app to work around an installation error.
2. For the first release only, run `CORRE_PLATANO_RELEASE_FIRST=1 mise run release:android`. For updates, confirm the Tauri version in `src-tauri/tauri.conf.json` produces a higher version code and run `CORRE_PLATANO_RELEASE_PREVIOUS=/absolute/path/to/previous.apk mise run release:android`. Enter passwords at the signing prompt. Keep the verified APK from `.cache/releases/`, the source revision, version code and both printed hashes together outside the checkout.
3. On a dedicated test device, install the previous owner-signed build, load synthetic training data, then use `mise exec -- adb -s "$ANDROID_SERIAL" install -r "$APK"` with the signed candidate. Restart and check notes, original bytes, goals, plan links, conversations and offline maps. Verify the same journey on the target Moto before accepting the release.
4. For rollback, prefer a forward fix with the same signer and a higher version code. Keep the pre-upgrade backup and matching old APK for clean recovery on a separate device. An older build can reject newer schemas. Never force a downgrade or clear the only copy of the library.

The filename audit cannot detect private data embedded in arbitrary file contents. Review the bundle inputs and use synthetic data for release testing.
