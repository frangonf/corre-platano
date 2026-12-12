# Set up Android SDK and Pixel AVD

Use this guide to provision the Android SDK, NDK, and the Pixel 9 Android 16 emulator, and to run the Pixel Maestro smoke suite.

## Prerequisites

- [mise](https://mise.jdx.dev/) installed and trusted (`mise trust`).
- On Linux, run `mise run setup:linux` if you have not already installed desktop/emulator runtime libraries.

Remove any shell `ANDROID_HOME` or `ANDROID_SDK_ROOT` exports from your dotfiles so direct terminal sessions cannot drift to another SDK.

## 1. Install the Android SDK and generate the Android project

```bash
mise install
mise run install
mise run android:init
mise run android:doctor
```

`android:init` accepts Android SDK licenses, installs the pinned SDK/NDK components, adds the `aarch64-linux-android` Rust target, and generates `src-tauri/gen/android`.

## 2. Create and verify the Pixel 9 AVD

```bash
mise run android:avd:init
```

On Linux, grant your user `/dev/kvm` access for emulator hardware acceleration, then re-authenticate your session before checking readiness:

```bash
mise run setup:linux
sudo usermod -aG kvm "$USER"
# Log out and back in before checking group membership.
mise run android:avd:doctor
```

## 3. Run the Pixel Maestro smoke suite

**Use a disposable emulator.** The smoke flow clears app data. Keep any existing library or only copy of a backup off this device. Use the pinned Pixel 9/API 36 image, including when you override the AVD name.

Run headlessly by default:

```bash
mise run test:android:avd
```

To exercise data recovery, run `mise run test:android:avd:archives`. This includes the smoke test, exports the synthetic library, saves a backup, clears the test app's state, restores and checks the imported workout. Only run it on a disposable Pixel 9/API 36 AVD. Synthetic files remain in Downloads.

If installation fails with `INSTALL_FAILED_INSUFFICIENT_STORAGE`, keep the existing AVD intact. Use a fresh Pixel 9/API 36 AVD with a larger data partition (10 GiB worked for S8). Set `CORRE_PLATANO_ANDROID_AVD` to that AVD's name. Check the selected emulator before testing.

To inspect the emulator window interactively:

```bash
CORRE_PLATANO_ANDROID_HEADLESS=0 mise run test:android:avd
```

If Maestro loses the connection, first check whether the intended emulator is still running and whether the host has available memory. Preserve any error evidence. The [December retry](../../specs/evidence/S8-integrated-personal-release.md#frozen-candidate) used 4 GiB of emulator RAM and a 12 GiB data partition. Those values describe that run. They are not pinned by the setup task.

When only a Maestro flow changed, or after a host timeout, confirm the same APK is still installed on the intended disposable AVD. Rerun the smoke without rebuilding. This also clears test app state and does not run the archive flow.

```bash
mise run test:android:avd:rerun
```

To target a separately provisioned AVD instead of the default `CorrePlatano_Maestro_Pixel_9_API_36`:

```bash
CORRE_PLATANO_ANDROID_AVD=Custom_Name mise run test:android:avd
```

_Note: Never run Pixel Maestro tasks (`test:android` or `test:android:rerun`) against a physical Motorola phone; see [Android testing and security model](../explanation/android-testing-and-security.md)._
