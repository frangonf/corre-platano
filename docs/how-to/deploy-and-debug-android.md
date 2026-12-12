# Deploy and debug on Android

Use this guide when working on Android-specific behavior (WebView rendering, Tauri capabilities, permissions, file picker, or secure storage) on a physical device.

## Prerequisites

- Android toolchain initialized (`mise run android:init`).
- Physical phone connected over USB or wireless ADB (`adb pair <ip>:<port>`, then `adb connect <ip>:<port>`).
- Confirm the target with `mise exec -- adb devices`. Select the intended phone explicitly. Leave other projects’ devices and network connections alone.

## Live hot-reload development on a phone

Android WebViews cannot reach `127.0.0.1` on your workstation. Pass the host LAN IPv4 address via `TAURI_DEV_HOST` so Vite listens on the LAN address (ports `1420` and `1421` for HMR):

```bash
# Secret-free: reads credentials only from device secure storage.
TAURI_DEV_HOST="$(mise exec -- node scripts/android-dev-host.ts)" mise run dev:android
```

Make sure the phone is on the same Wi-Fi network and firewall rules allow ports `1420` and `1421`. Frontend edits hot-reload in the WebView; Rust edits trigger an incremental rebuild, reinstall, and relaunch.

_(For live development with the local OpenCode Go probe key embedded, see [Test the Android coach probe](./test-the-coach-probe.md).)_

## Deploy a secret-free build to the Moto G85 5G

The `deploy:android` task is scoped to the owner's Motorola Moto G85 5G (it verifies the recorded manufacturer, model, product, and ARM64 ABI while ignoring emulators):

```bash
mise run deploy:android
```

This builds the secret-free ARM64 debug APK, installs it, cold-launches `MainActivity`, and verifies that the process stays running.

For other physical Android devices, select the device with `ANDROID_SERIAL` and invoke the lower-level tasks:

```bash
mise run build:android
ANDROID_SERIAL="your-device-serial" mise run install:android
```

## Measure responsiveness

1. Use a disposable test library and record the commit, build type, device, OS, dataset and whether the app was already running. For acceptance use the [signed build](sign-android.md) on the Moto G85. Keep debug and release results separate.
2. Open the installed app and select the intended device. Replace the example serial before running the commands.

   ```sh
   export ANDROID_SERIAL="your-device-serial"
   mise run profile:android
   ```

3. Capture a baseline, then repeat after import, list, summary, chart, map replay and Coach. Compare samples from the same process. Frame counters are cumulative and may reset on restart. A missing value means Android did not expose the counter. Keep raw dumps and device identifiers private.
4. Measure time to usable content separately from activity launch. Record trials, warm or cold state, the affected view and any crash or application-not-responding event. Follow the [repeatable workload](../../specs/evidence/S8-integrated-personal-release.md#remaining-checks-on-a-release-candidate) and compare with the [phone budgets](../../specs/MVP-plan.md#performance-targets).
5. Check large text, TalkBack, contrast, Android Back and document picker return paths. Audit requests for offline behavior while keeping connectivity unchanged. Never toggle airplane mode or run Pixel Maestro flows on the Moto.

See [counter definitions](../reference/mise-tasks-and-env.md#android-profile-output) and the [debug emulator measurements](../../specs/evidence/S8-integrated-personal-release.md#android-responsiveness-remains-open).

## Reclaim Android build disk space

Rust compiles dependencies separately per Android ABI (`aarch64` and `x86_64`). Remove generated Android/Gradle caches with:

```bash
mise run clean:android
```
