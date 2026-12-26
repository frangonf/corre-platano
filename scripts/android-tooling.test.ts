import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  androidEmulatorArgs,
  parseAdbDevices,
  resolveAndroidAvdHome,
  resolveAndroidAvdName,
  resolveAndroidDevHost,
  selectAndroidBuildTarget,
  selectApkPath,
  selectAvdName,
  selectDeviceSerial,
  selectLatestVersionPath,
  selectPhysicalAndroidTarget,
  selectRunningAvd,
  selectRunningEmulator,
} from "./android-tooling.ts";

await test("androidEmulatorArgs starts an automation-ready isolated AVD", () => {
  assert.deepEqual(androidEmulatorArgs("CorrePlatano_Test", true), [
    "-avd",
    "CorrePlatano_Test",
    "-no-snapshot-save",
    "-no-window",
    "-no-audio",
    "-no-boot-anim",
  ]);
});

await test("resolveAndroidAvdName defaults to the dedicated CorrePlatano Maestro device", () => {
  assert.equal(
    resolveAndroidAvdName(undefined),
    "CorrePlatano_Maestro_Pixel_9_API_36",
  );
  assert.equal(resolveAndroidAvdName("Custom_AVD"), "Custom_AVD");
});

await test("resolveAndroidAvdHome keeps command-line tools and the emulator on the XDG path", () => {
  assert.equal(
    resolveAndroidAvdHome(
      undefined,
      "/home/test-user/.config",
      "/home/test-user",
    ),
    "/home/test-user/.config/.android/avd",
  );
});

await test("resolveAndroidDevHost keeps an explicitly configured TAURI_DEV_HOST", () => {
  const run = () => {
    throw new Error("network detection must not run");
  };

  assert.equal(
    resolveAndroidDevHost("192.168.2.27", "linux", run),
    "192.168.2.27",
  );
});

await test("resolveAndroidDevHost detects the default-route IPv4 on Linux", () => {
  const calls: string[][] = [];
  const host = resolveAndroidDevHost(undefined, "linux", (command, args) => {
    calls.push([command, ...args]);
    return "1.1.1.1 via 192.168.2.1 dev ens18 src 192.168.2.27 uid 1000\n";
  });

  assert.equal(host, "192.168.2.27");
  assert.deepEqual(calls, [["ip", "-4", "route", "get", "1.1.1.1"]]);
});

await test("resolveAndroidDevHost rejects Linux route output without a source address", () => {
  assert.throws(
    () =>
      resolveAndroidDevHost(
        undefined,
        "linux",
        () => "1.1.1.1 via 192.168.2.1 dev ens18\n",
      ),
    /Set TAURI_DEV_HOST/,
  );
});

await test("resolveAndroidDevHost resolves the default interface IPv4 on macOS", () => {
  const calls: string[][] = [];
  const outputs = [
    "   route to: 1.1.1.1\ndestination: default\n    gateway: 192.168.2.1\n  interface: en0\n",
    "192.168.2.27\n",
  ];
  const host = resolveAndroidDevHost(undefined, "darwin", (command, args) => {
    calls.push([command, ...args]);
    const output = outputs.shift();
    if (output === undefined) throw new Error("unexpected extra command");
    return output;
  });

  assert.equal(host, "192.168.2.27");
  assert.deepEqual(calls, [
    ["route", "-n", "get", "1.1.1.1"],
    ["ipconfig", "getifaddr", "en0"],
  ]);
});

await test("resolveAndroidDevHost rejects unsupported platforms without probing the network", () => {
  const run = () => {
    throw new Error("network detection must not run");
  };

  assert.throws(
    () => resolveAndroidDevHost(undefined, "win32", run),
    /Set TAURI_DEV_HOST/,
  );
});

await test("parseAdbDevices keeps only ready Android devices", () => {
  assert.deepEqual(
    parseAdbDevices(`List of devices attached
emulator-5554 device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64
emulator-5556 offline transport_id:2
phone-123 unauthorized usb:1-1

`),
    [{ serial: "emulator-5554", state: "device" }],
  );
});

await test("selectPhysicalAndroidTarget selects the current Motorola among other devices", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "other-phone", state: "device" as const },
    { serial: "motorola-phone", state: "device" as const },
  ];
  const identities = new Map([
    [
      "other-phone",
      {
        manufacturer: "Google",
        model: "Pixel 9",
        product: "tokay",
        abi: "arm64-v8a",
      },
    ],
    [
      "motorola-phone",
      {
        manufacturer: "motorola",
        model: "moto g85 5G",
        product: "malmo_gen",
        abi: "arm64-v8a",
      },
    ],
  ]);

  assert.equal(
    selectPhysicalAndroidTarget(devices, identities, {
      manufacturer: "motorola",
      model: "moto g85 5G",
      product: "malmo_gen",
      abi: "arm64-v8a",
    }),
    "motorola-phone",
  );
});

await test("selectPhysicalAndroidTarget rejects a different physical phone", () => {
  const devices = [{ serial: "other-phone", state: "device" as const }];
  const identities = new Map([
    [
      "other-phone",
      {
        manufacturer: "Google",
        model: "Pixel 9",
        product: "tokay",
        abi: "arm64-v8a",
      },
    ],
  ]);

  assert.equal(
    selectPhysicalAndroidTarget(devices, identities, {
      manufacturer: "motorola",
      model: "moto g85 5G",
      product: "malmo_gen",
      abi: "arm64-v8a",
    }),
    null,
  );
});

await test("selectRunningEmulator honors the requested ready emulator", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "emulator-5556", state: "device" as const },
  ];

  assert.equal(
    selectRunningEmulator(devices, "emulator-5556"),
    "emulator-5556",
  );
});

await test("selectRunningAvd finds the emulator using the requested AVD", () => {
  const devices = [
    { serial: "phone-123", state: "device" as const },
    { serial: "emulator-5554", state: "device" as const },
    { serial: "emulator-5556", state: "device" as const },
  ];

  assert.equal(
    selectRunningAvd(
      devices,
      new Map([
        ["emulator-5554", "Pixel_Tablet"],
        ["emulator-5556", "CorrePlatano_Pixel_9_API_36"],
      ]),
      "CorrePlatano_Pixel_9_API_36",
    ),
    "emulator-5556",
  );
});

await test("selectAvdName rejects an unavailable requested virtual device", () => {
  assert.throws(
    () => selectAvdName(["Pixel_9", "Pixel_Tablet"], "Missing_AVD"),
    /Missing_AVD.*Pixel_9, Pixel_Tablet/,
  );
});

await test("selectAvdName uses the first available virtual device by default", () => {
  assert.equal(selectAvdName(["Pixel_9", "Pixel_Tablet"]), "Pixel_9");
});

await test("selectAndroidBuildTarget defaults to ARM64 for physical phones", () => {
  assert.equal(selectAndroidBuildTarget(), "aarch64");
});

await test("selectAndroidBuildTarget accepts the x86_64 emulator ABI", () => {
  assert.equal(selectAndroidBuildTarget("x86_64"), "x86_64");
});

await test("selectAndroidBuildTarget detects an x86_64 Android device", () => {
  assert.equal(selectAndroidBuildTarget(undefined, "x86_64"), "x86_64");
});

await test("selectAndroidBuildTarget rejects an unsupported device ABI", () => {
  assert.throws(
    () => selectAndroidBuildTarget(undefined, "armeabi-v7a"),
    /Unsupported Android device ABI "armeabi-v7a".*arm64-v8a, x86_64/,
  );
});

await test("selectAndroidBuildTarget rejects unsupported Android ABIs", () => {
  assert.throws(
    () => selectAndroidBuildTarget("mips"),
    /Unsupported Android build target "mips".*aarch64, x86_64/,
  );
});

await test("selectApkPath prefers the universal application APK", () => {
  assert.equal(
    selectApkPath([
      "/build/app-arm64-v8a-debug.apk",
      "/build/app-universal-debug.apk",
      "/build/app-debug-androidTest.apk",
    ]),
    "/build/app-universal-debug.apk",
  );
});

await test("selectApkPath accepts one architecture-specific application APK", () => {
  assert.equal(
    selectApkPath([
      "/build/app-debug-androidTest.apk",
      "/build/app-arm64-v8a-debug.apk",
    ]),
    "/build/app-arm64-v8a-debug.apk",
  );
});

await test("selectApkPath rejects an empty application artifact set", () => {
  assert.throws(
    () => selectApkPath(["/build/app-debug-androidTest.apk"]),
    /No installable Android APK/,
  );
});

await test("selectDeviceSerial honors a configured ready device", () => {
  const devices = [
    { serial: "emulator-5554", state: "device" as const },
    { serial: "phone-123", state: "device" as const },
  ];

  assert.equal(selectDeviceSerial(devices, "phone-123"), "phone-123");
});

await test("selectDeviceSerial uses the only ready device", () => {
  const devices = [{ serial: "emulator-5554", state: "device" as const }];

  assert.equal(selectDeviceSerial(devices), "emulator-5554");
});

await test("selectLatestVersionPath chooses the newest installed Android NDK", () => {
  assert.equal(
    selectLatestVersionPath([
      "/sdk/ndk/27.0.12077973",
      "/sdk/ndk/26.3.11579264",
      "/sdk/ndk/27.1.12297006",
    ]),
    "/sdk/ndk/27.1.12297006",
  );
});

await test("Maestro ignores a phone serial and requires the named AVD", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "maestro-device-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const adb = join(dir, "adb");
  writeFileSync(
    adb,
    `#!/bin/sh
case "$*" in
  devices)
    echo "List of devices attached"
    echo "phone device"
    if [ "$EMULATORS" = 1 ]; then
      echo "emulator-5554 device"
      echo "emulator-5556 device"
    fi ;;
  "-s emulator-5554 emu avd name") echo "Unrelated" ;;
  "-s emulator-5556 emu avd name") echo "CorrePlatano_Maestro_Pixel_9_API_36" ;;
  *sys.boot_completed) echo 1 ;;
  *keyevent*) exit 0 ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  );
  function select(emulators: boolean, serial: string) {
    return spawnSync(
      process.execPath,
      ["scripts/android-device.ts", "--maestro", "--print-serial"],
      {
        encoding: "utf8",
        env: {
          ADB_BINARY: adb,
          ANDROID_HOME: dir,
          ANDROID_SERIAL: serial,
          EMULATORS: emulators ? "1" : "0",
        },
      },
    );
  }
  for (const serial of ["", "phone"]) {
    const phoneOnly = select(false, serial);
    assert.match(phoneOnly.stderr, /Android emulator binary was not found/);
    assert.equal(phoneOnly.stdout, "");
  }
  const mixed = select(true, "phone");
  assert.equal(mixed.status, 0, mixed.stderr);
  assert.equal(mixed.stdout, "emulator-5556");
});

await test("deployment builds start without inherited probe settings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-env-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const adb = join(dir, "adb");
  writeFileSync(
    adb,
    `#!/bin/sh
case "$*" in
  devices) echo "List of devices attached"; echo "mock device" ;;
  *ro.product.manufacturer) echo motorola ;;
  *ro.product.model) echo "moto g85 5G" ;;
  *ro.product.name) echo malmo_gen ;;
  *ro.product.cpu.abi) echo arm64-v8a ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(dir, "mise"),
    `#!/bin/sh
set -e
[ -z "$CORRE_PLATANO_DEV_OPENCODE_API_KEY$OPENCODE_API_KEY$VITE_ENABLE_PROBES" ]
[ "$CORRE_PLATANO_ANDROID_TARGET" = aarch64 ]
echo "$*"
# Stop before installation.
exit 1
`,
    { mode: 0o700 },
  );
  for (const probe of [false, true]) {
    const build = spawnSync(
      process.execPath,
      ["scripts/android-deploy.ts", ...(probe ? ["--probe"] : [])],
      {
        encoding: "utf8",
        env: {
          PATH: dir,
          ADB_BINARY: adb,
          CORRE_PLATANO_DEV_OPENCODE_API_KEY: "synthetic",
          OPENCODE_API_KEY: "synthetic",
          VITE_ENABLE_PROBES: "1",
        },
      },
    );
    assert.equal(
      build.stdout.trim(),
      probe ? "run build:android:probe" : "run build:android",
    );
  }
});
