import { spawnSync } from "node:child_process";

import { distributionBuildEnv } from "./android-distribute.ts";
import {
  type AndroidDeviceIdentity,
  parseAdbDevices,
  selectPhysicalAndroidTarget,
} from "./android-tooling.ts";

const APP_ID = "com.frangonf.correplatano";
const MAIN_ACTIVITY = `${APP_ID}/.MainActivity`;
const TARGET: AndroidDeviceIdentity = {
  manufacturer: "motorola",
  model: "moto g85 5G",
  product: "malmo_gen",
  abi: "arm64-v8a",
};
const adb = process.env.ADB_BINARY ?? "adb";
const probe = process.argv.includes("--probe");

function capture(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      (result.stderr || result.stdout).trim() || `${command} failed.`,
    );
  }
  return result.stdout.trim();
}

function captureForTarget(serial: string, args: string[]): string {
  const result = spawnSync(adb, ["-s", serial, ...args], {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error("Failed to query the connected Motorola target.");
  }
  return result.stdout.trim();
}

function runBuild(task: string) {
  const result = spawnSync("mise", ["run", task], {
    // The explicit probe task loads its own key from the configured file.
    env: distributionBuildEnv(process.env),
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${task} failed.`);
}

function runForTarget(serial: string, command: string, args: string[]) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      ANDROID_SERIAL: serial,
    },
    maxBuffer: 50 * 1024 * 1024,
  });
  const redact = (output: string) =>
    output.replaceAll(serial, "[redacted-device]");
  process.stdout.write(redact(result.stdout));
  process.stderr.write(redact(result.stderr));
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed for the Motorola target.`);
}

const devices = parseAdbDevices(capture(adb, ["devices"]));
const identities = new Map<string, AndroidDeviceIdentity>();
for (const { serial } of devices) {
  if (serial.startsWith("emulator-")) continue;
  try {
    identities.set(serial, {
      manufacturer: capture(adb, [
        "-s",
        serial,
        "shell",
        "getprop",
        "ro.product.manufacturer",
      ]),
      model: capture(adb, [
        "-s",
        serial,
        "shell",
        "getprop",
        "ro.product.model",
      ]),
      product: capture(adb, [
        "-s",
        serial,
        "shell",
        "getprop",
        "ro.product.name",
      ]),
      abi: capture(adb, [
        "-s",
        serial,
        "shell",
        "getprop",
        "ro.product.cpu.abi",
      ]),
    });
  } catch {
    // Ignore physical devices that disconnect while the deployment target is selected.
  }
}

const serial = selectPhysicalAndroidTarget(devices, identities, TARGET);
if (!serial) {
  throw new Error(
    "Exactly one ready Motorola Moto G85 5G target is required. Check adb authorization and connectivity.",
  );
}

runBuild(probe ? "build:android:probe" : "build:android");
runForTarget(serial, process.execPath, ["scripts/android-install.ts"]);
runForTarget(serial, adb, ["-s", serial, "shell", "am", "force-stop", APP_ID]);
runForTarget(serial, adb, [
  "-s",
  serial,
  "shell",
  "am",
  "start",
  "-W",
  "-n",
  MAIN_ACTIVITY,
]);
const pid = captureForTarget(serial, ["shell", "pidof", APP_ID]);
if (!pid)
  throw new Error(
    "CorrePlatano did not remain running on the Motorola target.",
  );

console.log(
  `${probe ? "Probe" : "Secret-free"} ARM64 app installed, cold-launched, and verified on the Motorola target.`,
);
