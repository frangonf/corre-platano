import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { selectLatestVersionPath } from "./android-tooling.ts";

const FIREBASE_CONFIG = "firebase/google-services.json";
const APK =
  "src-tauri/gen/android/app/build/outputs/apk/arm64/debug/app-arm64-debug.apk";
const FIREBASE = ["exec", "firebase@15.34.1", "--", "firebase"];

type GoogleServices = {
  project_info?: { project_id?: string };
  client?: {
    client_info?: {
      mobilesdk_app_id?: string;
      android_client_info?: { package_name?: string };
    };
  }[];
};

export function firebaseAndroidApp(
  config: GoogleServices,
  packageName: string,
) {
  const projectId = config.project_info?.project_id?.trim();
  const appId = config.client
    ?.find(
      ({ client_info }) =>
        client_info?.android_client_info?.package_name === packageName,
    )
    ?.client_info?.mobilesdk_app_id?.trim();
  if (!projectId || !appId) {
    throw new Error(
      `No Firebase Android app for ${packageName} in ${FIREBASE_CONFIG}.`,
    );
  }
  return { projectId, appId };
}

export function distributionBuildEnv(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = {
    ...env,
    CORRE_PLATANO_ANDROID_TARGET: "aarch64",
  };
  // The probe build can compile this key into a debug binary.
  delete clean.CORRE_PLATANO_DEV_OPENCODE_API_KEY;
  delete clean.OPENCODE_API_KEY;
  // Probe builds also enable the in-app probe screens.
  delete clean.VITE_ENABLE_PROBES;
  return clean;
}

export function assertFirebaseApk(badging: string, packageName: string): void {
  if (badging.match(/^package: name='([^']+)'/mu)?.[1] !== packageName) {
    throw new Error(`APK package does not match ${packageName}.`);
  }
  if (!/^native-code: 'arm64-v8a'[^\S\r\n]*$/mu.test(badging)) {
    throw new Error("Expected the split APK with only arm64-v8a native code.");
  }
}

async function distribute(): Promise<void> {
  const account = process.env.CORRE_PLATANO_FIREBASE_ACCOUNT?.trim();
  const testers = process.env.CORRE_PLATANO_FIREBASE_TESTERS?.trim();
  const groups = process.env.CORRE_PLATANO_FIREBASE_GROUPS?.trim();
  if (!account || (!testers && !groups)) {
    throw new Error(
      "Set CORRE_PLATANO_FIREBASE_ACCOUNT and either CORRE_PLATANO_FIREBASE_TESTERS or CORRE_PLATANO_FIREBASE_GROUPS.",
    );
  }
  if (!existsSync(FIREBASE_CONFIG)) {
    throw new Error(
      `Put your CorrePlatano Firebase config at ${FIREBASE_CONFIG}.`,
    );
  }
  const { identifier: packageName } = JSON.parse(
    readFileSync("src-tauri/tauri.conf.json", "utf8"),
  ) as { identifier: string };
  const { projectId, appId } = firebaseAndroidApp(
    JSON.parse(readFileSync(FIREBASE_CONFIG, "utf8")) as GoogleServices,
    packageName,
  );

  const buildEnv = distributionBuildEnv(process.env);
  const firebaseEnv = { ...buildEnv };
  delete firebaseEnv.FIREBASE_TOKEN;
  delete firebaseEnv.GOOGLE_APPLICATION_CREDENTIALS;
  const target = [
    "--project",
    projectId,
    "--account",
    account,
    "--non-interactive",
  ];
  const apps = JSON.parse(
    execFileSync(
      "mise",
      [...FIREBASE, "apps:list", "ANDROID", ...target, "--json"],
      {
        encoding: "utf8",
        env: firebaseEnv,
      },
    ),
  ) as { result?: { appId: string; packageName: string }[] };
  if (
    !apps.result?.some(
      (app) => app.appId === appId && app.packageName === packageName,
    )
  ) {
    throw new Error(
      `Firebase project ${projectId} does not list the configured ${packageName} app.`,
    );
  }

  const sdkRoot = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const buildTools = sdkRoot && join(sdkRoot, "build-tools");
  const aapt =
    buildTools &&
    existsSync(buildTools) &&
    selectLatestVersionPath(
      readdirSync(buildTools)
        .map((version) => join(buildTools, version, "aapt"))
        .filter((path) => existsSync(path)),
    );
  if (!aapt)
    throw new Error(
      "Android build tools are missing. Run mise run android:sdk.",
    );

  // Require a fresh split APK; probe builds write to the universal path.
  const apksigner = join(dirname(aapt), "apksigner");
  rmSync(APK, { force: true });
  execFileSync("mise", ["run", "build:android", "--", "--split-per-abi"], {
    env: buildEnv,
    stdio: "inherit",
  });
  assertFirebaseApk(
    execFileSync(aapt, ["dump", "badging", APK], { encoding: "utf8" }),
    packageName,
  );
  execFileSync(apksigner, ["verify", APK], { stdio: "inherit" });

  const revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], {
    encoding: "utf8",
  }).trim();
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(APK) as AsyncIterable<Buffer>) {
    digest.update(chunk);
  }
  const notes = `CorrePlatano Android debug · ${revision}${dirty ? " (with local changes)" : ""}\nAPK SHA-256: ${digest.digest("hex")}`;
  execFileSync(
    "mise",
    [
      ...FIREBASE,
      "appdistribution:distribute",
      APK,
      ...target,
      "--app",
      appId,
      ...(testers ? ["--testers", testers] : []),
      ...(groups ? ["--groups", groups] : []),
      "--release-notes",
      notes,
    ],
    { env: firebaseEnv, stdio: "inherit" },
  );
}

if (import.meta.main) await distribute();
