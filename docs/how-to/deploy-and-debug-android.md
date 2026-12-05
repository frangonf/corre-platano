# Deploy and debug on Android

Use this guide when working on Android-specific behavior (WebView rendering, Tauri capabilities, permissions, file picker, or secure storage) on a physical device.

## Prerequisites

- Android toolchain initialized (`mise run android:init`).
- Physical phone connected over USB or wireless ADB (`adb pair <ip>:<port>`, then `adb connect <ip>:<port>`).
- If another device or emulator is attached, stop the extra emulator (`adb -s emulator-5554 emu kill`) or select the phone when prompted.

## Live hot-reload development on a phone

Android WebViews cannot reach `127.0.0.1` on your workstation. Pass the host LAN IPv4 address via `TAURI_DEV_HOST` so Vite listens on the LAN address (ports `1420` and `1421` for HMR):

```bash
# Secret-free: reads credentials only from device secure storage.
TAURI_DEV_HOST="$(node scripts/android-dev-host.ts)" mise run dev:android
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
ANDROID_SERIAL=<device-serial> mise run install:android
```

## Reclaim Android build disk space

Rust compiles dependencies separately per Android ABI (`aarch64` and `x86_64`). Remove generated Android/Gradle caches with:

```bash
mise run clean:android
```
