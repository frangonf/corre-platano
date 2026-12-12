import assert from "node:assert/strict";
import test from "node:test";

import {
  assertFirebaseApk,
  distributionBuildEnv,
  firebaseAndroidApp,
} from "./android-distribute.ts";

const packageName = "com.frangonf.correplatano";
const googleServices = {
  project_info: { project_id: "test-project" },
  client: [
    {
      client_info: {
        mobilesdk_app_id: "1:123:android:aaaa",
        android_client_info: { package_name: "com.example.other" },
      },
    },
    {
      client_info: {
        mobilesdk_app_id: "1:123:android:bbbb",
        android_client_info: { package_name: packageName },
      },
    },
  ],
};

await test("selects only the Firebase app matching the APK package", () => {
  assert.deepEqual(firebaseAndroidApp(googleServices, packageName), {
    projectId: "test-project",
    appId: "1:123:android:bbbb",
  });
  assert.throws(
    () => firebaseAndroidApp(googleServices, "com.example.unregistered"),
    /No Firebase Android app/,
  );
});

await test("the distribution build drops both forms of the developer probe credential", () => {
  assert.deepEqual(
    distributionBuildEnv({
      CORRE_PLATANO_DEV_OPENCODE_API_KEY: "synthetic-compile-time-key",
      OPENCODE_API_KEY: "synthetic-shell-key",
      VITE_ENABLE_PROBES: "1",
      CORRE_PLATANO_ANDROID_TARGET: "x86_64",
      PATH: "/usr/bin",
    }),
    { CORRE_PLATANO_ANDROID_TARGET: "aarch64", PATH: "/usr/bin" },
  );
});

await test("rejects an emulator APK, wrong package, or unexpected ABI before upload", () => {
  const badging = (name: string, abi: string): string =>
    `package: name='${name}' versionCode='1' versionName='0.1.0'\nnative-code: ${abi}\n`;
  assert.doesNotThrow(() =>
    assertFirebaseApk(badging(packageName, "'arm64-v8a'"), packageName),
  );
  for (const abi of ["'x86_64'", "'arm64-v8a' 'x86_64'"]) {
    assert.throws(
      () => assertFirebaseApk(badging(packageName, abi), packageName),
      /arm64-v8a/,
    );
  }
  assert.throws(
    () =>
      assertFirebaseApk(
        badging("com.example.other", "'arm64-v8a'"),
        packageName,
      ),
    /APK package/,
  );
});
