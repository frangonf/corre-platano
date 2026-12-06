import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  ANDROID_BACKUP_RULES,
  ANDROID_BUNDLED_MAP_BRIDGE,
  ANDROID_KEYRING_BRIDGE,
  ANDROID_MODERN_SPLASH_THEME,
  ANDROID_NATIVE_PLATFORM_BRIDGE,
  ANDROID_SPLASH_COLOR,
  RUSTLS_PLATFORM_VERIFIER_MAVEN_URL,
  RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE,
  addAndroidBackEventBridge,
  addAndroidKeyboardHandling,
  addAndroidNativeInitialization,
  addPmtilesNoCompress,
  addRustlsPlatformVerifierDependency,
  addRustlsPlatformVerifierProguardRule,
  addRustlsPlatformVerifierRepository,
  configureGeneratedAndroidProject,
  hardenAndroidManifest,
  resolveRustlsPlatformVerifierVersion,
} from "./android-manifest.ts";

await test("disables Android app backups without changing other application attributes", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:label="@string/app_name" android:allowBackup="true">
  </application>
</manifest>`;

  const hardened = hardenAndroidManifest(manifest);

  assert.match(hardened, /android:label="@string\/app_name"/);
  assert.match(hardened, /android:allowBackup="false"/);
  assert.match(hardened, /android:fullBackupContent="false"/);
  assert.match(hardened, /android:dataExtractionRules="@xml\/backup_rules"/);
  assert.equal(hardenAndroidManifest(hardened), hardened);
});

await test("applies the native splash theme to the Android main activity", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:theme="@style/Theme.corre_platano">
    <activity android:name=".MainActivity" android:exported="true" />
  </application>
</manifest>`;

  const configured = hardenAndroidManifest(manifest);

  assert.match(
    configured,
    /<activity\s+android:windowSoftInputMode="adjustResize"\s+android:theme="@style\/Theme\.corre_platano\.Splash"\s+android:name="\.MainActivity"/,
  );
  assert.equal(hardenAndroidManifest(configured), configured);
});

await test("normalizes an existing activity soft input mode instead of duplicating it", () => {
  const manifest = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <application>
    <activity android:name=".MainActivity" android:windowSoftInputMode="adjustPan" />
  </application>
</manifest>`;

  const configured = hardenAndroidManifest(manifest);

  assert.match(configured, /android:windowSoftInputMode="adjustResize"/);
  assert.equal(configured.match(/android:windowSoftInputMode/g)?.length, 1);
  assert.equal(hardenAndroidManifest(configured), configured);
});

await test("extracts the bundled map before Tauri and initializes native contexts after it", () => {
  const activity = `class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }
}`;

  const initialized = addAndroidNativeInitialization(activity);

  assert.match(
    initialized,
    /BundledMap\.prepare\(applicationContext\)\n {4}super\.onCreate\(savedInstanceState\)\n {4}io\.crates\.keyring\.Keyring\.initializeNdkContext\(applicationContext\)\n {4}NativePlatform\.initialize\(applicationContext\)/,
  );
});

await test("offers Android back to the SPA before leaving the app", () => {
  const activity = `class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}`;

  const configured = addAndroidBackEventBridge(activity);

  assert.match(configured, /import android\.webkit\.WebView/);
  assert.match(configured, /import androidx\.activity\.OnBackPressedCallback/);
  assert.match(configured, /corre-platano:android-back/);
  assert.match(configured, /event\.defaultPrevented/);
  assert.match(configured, /onBackPressedDispatcher\.onBackPressed\(\)/);
  assert.equal(addAndroidBackEventBridge(configured), configured);
});

await test("sizes the WebView above the Android software keyboard", () => {
  const activity = addAndroidNativeInitialization(
    addAndroidBackEventBridge(`class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}`),
  );

  const configured = addAndroidKeyboardHandling(activity);

  assert.match(configured, /import android\.os\.Build/);
  assert.match(configured, /import android\.view\.ViewGroup/);
  assert.match(configured, /import android\.view\.WindowManager/);
  assert.match(configured, /corre-platano:soft-input/);
  assert.match(
    configured,
    /SOFT_INPUT_ADJUST_NOTHING or\n\s+WindowManager\.LayoutParams\.SOFT_INPUT_STATE_UNCHANGED/,
  );
  assert.match(configured, /corre-platano:keyboard-insets/);
  assert.match(configured, /WindowInsetsCompat\.Type\.ime\(\)\)\.bottom/);
  assert.match(configured, /targetHeight = availableHeight - imeBottom/);
  assert.match(
    configured,
    /params\.height = ViewGroup\.LayoutParams\.MATCH_PARENT/,
  );
  assert.equal(addAndroidKeyboardHandling(configured), configured);
  assert.equal(configured.match(/override fun onWebViewCreate/g)?.length, 1);
});

await test("completes partially configured Android native initialization without duplicates", () => {
  const activity = `super.onCreate(savedInstanceState)
    io.crates.keyring.Keyring.initializeNdkContext(applicationContext)
`;

  const initialized = addAndroidNativeInitialization(activity);

  assert.equal(initialized.match(/Keyring\.initializeNdkContext/g)?.length, 1);
  assert.equal(initialized.match(/NativePlatform\.initialize/g)?.length, 1);
});

await test("declares an atomic checksum-validated bundled map extraction", () => {
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /\.bundled-installing\.pmtiles/);
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /120246929L/);
  assert.match(
    ANDROID_BUNDLED_MAP_BRIDGE,
    /d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9/,
  );
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /DigestInputStream/);
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /output\.fd\.sync\(\)/);
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /staging\.renameTo\(destination\)/);
  assert.doesNotMatch(ANDROID_BUNDLED_MAP_BRIDGE, /destination\.delete\(\)/);
  assert.match(
    ANDROID_BUNDLED_MAP_BRIDGE,
    /maps\/galicia-mdt25-terrain\.pmtiles/,
  );
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /118359490L/);
  assert.match(
    ANDROID_BUNDLED_MAP_BRIDGE,
    /170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6/,
  );
  assert.match(ANDROID_BUNDLED_MAP_BRIDGE, /bundled-terrain\.pmtiles/);
});

await test("declares the keyring JNI bridge expected by the Android credential store", () => {
  assert.match(ANDROID_KEYRING_BRIDGE, /package io\.crates\.keyring/);
  assert.match(
    ANDROID_KEYRING_BRIDGE,
    /external fun initializeNdkContext\(context: Context\)/,
  );
});

await test("declares the app JNI bridge for Android TLS initialization", () => {
  assert.match(
    ANDROID_NATIVE_PLATFORM_BRIDGE,
    /package com\.frangonf\.correplatano/,
  );
  assert.match(
    ANDROID_NATIVE_PLATFORM_BRIDGE,
    /external fun initialize\(context: Context\)/,
  );
});

await test("keeps packaged PMTiles uncompressed for efficient Android extraction", () => {
  const build = `android {
    compileSdk = 36
}`;

  const configured = addPmtilesNoCompress(build);

  assert.match(
    configured,
    /androidResources \{\n {8}noCompress \+= "pmtiles"\n {4}\}/,
  );
  assert.equal(addPmtilesNoCompress(configured), configured);
});

await test("adds the Cargo-locked rustls platform verifier Maven dependency and upgrades legacy AAR entries", () => {
  const build = `dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
}`;

  const configured = addRustlsPlatformVerifierDependency(build, "0.2.0");

  assert.match(
    configured,
    /implementation\("org\.rustls:rustls-platform-verifier:0\.2\.0"\)/,
  );
  assert.equal(
    addRustlsPlatformVerifierDependency(configured, "0.2.0"),
    configured,
  );

  const upgraded = addRustlsPlatformVerifierDependency(
    `dependencies {\n    implementation(files("libs/rustls-platform-verifier.aar"))\n}`,
    "0.2.0",
  );
  assert.match(
    upgraded,
    /implementation\("org\.rustls:rustls-platform-verifier:0\.2\.0"\)/,
  );
  assert.doesNotMatch(upgraded, /libs\/rustls-platform-verifier\.aar/);
});

await test("adds the scoped org.rustls Maven repository to the generated root Gradle build", () => {
  const rootBuild = `allprojects {
    repositories {
        google()
        mavenCentral()
    }
}`;

  const configured = addRustlsPlatformVerifierRepository(rootBuild);

  assert.ok(configured.includes(RUSTLS_PLATFORM_VERIFIER_MAVEN_URL));
  assert.match(configured, /includeGroup\("org\.rustls"\)/);
  assert.equal(addRustlsPlatformVerifierRepository(configured), configured);
});

await test("resolves the pinned rustls Android component version from Cargo metadata", () => {
  const metadata = JSON.stringify({
    packages: [
      {
        name: "rustls-platform-verifier-android",
        version: "0.2.0",
      },
    ],
  });

  assert.equal(resolveRustlsPlatformVerifierVersion(metadata), "0.2.0");
});

await test("adds the rustls ProGuard keep rule idempotently", () => {
  const configured = addRustlsPlatformVerifierProguardRule("# existing");
  assert.ok(configured.includes(RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE));
  assert.equal(addRustlsPlatformVerifierProguardRule(configured), configured);
});

await test("configures the generated Android project with native bridges", (context) => {
  const root = mkdtempSync(join(tmpdir(), "corre-platano-android-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceRoot = join(root, "src-tauri/gen/android/app/src/main");
  const manifestPath = join(sourceRoot, "AndroidManifest.xml");
  const rootBuildPath = join(root, "src-tauri/gen/android/build.gradle.kts");
  const buildPath = join(root, "src-tauri/gen/android/app/build.gradle.kts");
  const proguardPath = join(
    root,
    "src-tauri/gen/android/app/proguard-rules.pro",
  );
  const legacyVerifierAarPath = join(
    root,
    "src-tauri/gen/android/app/libs/rustls-platform-verifier.aar",
  );
  const activityPath = join(
    sourceRoot,
    "java/com/frangonf/correplatano/MainActivity.kt",
  );
  const iconPath = join(
    root,
    "src-tauri/icons/android/mipmap-mdpi/ic_launcher.png",
  );
  mkdirSync(dirname(activityPath), { recursive: true });
  mkdirSync(dirname(iconPath), { recursive: true });
  mkdirSync(dirname(legacyVerifierAarPath), { recursive: true });
  writeFileSync(
    manifestPath,
    "<manifest><application></application></manifest>",
  );
  writeFileSync(
    rootBuildPath,
    "allprojects {\n    repositories {\n        google()\n        mavenCentral()\n    }\n}\n",
  );
  writeFileSync(
    buildPath,
    'android {\n}\n\ndependencies {\n    implementation(files("libs/rustls-platform-verifier.aar"))\n}\n',
  );
  writeFileSync(proguardPath, "# base proguard\n");
  writeFileSync(legacyVerifierAarPath, "stale legacy verifier component");
  writeFileSync(
    activityPath,
    `class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
  }
}
`,
  );
  writeFileSync(iconPath, "launcher icon");

  assert.equal(configureGeneratedAndroidProject(root, "0.2.0"), true);

  assert.match(
    readFileSync(activityPath, "utf8"),
    /Keyring\.initializeNdkContext\(applicationContext\)/,
  );
  assert.match(
    readFileSync(activityPath, "utf8"),
    /corre-platano:android-back/,
  );
  assert.match(
    readFileSync(activityPath, "utf8"),
    /corre-platano:keyboard-insets/,
  );
  assert.equal(
    readFileSync(join(sourceRoot, "java/io/crates/keyring/Keyring.kt"), "utf8"),
    ANDROID_KEYRING_BRIDGE,
  );
  assert.equal(
    readFileSync(
      join(sourceRoot, "java/com/frangonf/correplatano/NativePlatform.kt"),
      "utf8",
    ),
    ANDROID_NATIVE_PLATFORM_BRIDGE,
  );
  assert.equal(
    readFileSync(
      join(sourceRoot, "java/com/frangonf/correplatano/BundledMap.kt"),
      "utf8",
    ),
    ANDROID_BUNDLED_MAP_BRIDGE,
  );
  assert.ok(
    readFileSync(rootBuildPath, "utf8").includes(
      RUSTLS_PLATFORM_VERIFIER_MAVEN_URL,
    ),
  );
  assert.match(
    readFileSync(buildPath, "utf8"),
    /implementation\("org\.rustls:rustls-platform-verifier:0\.2\.0"\)/,
  );
  assert.doesNotMatch(
    readFileSync(buildPath, "utf8"),
    /libs\/rustls-platform-verifier\.aar/,
  );
  assert.match(readFileSync(buildPath, "utf8"), /noCompress \+= "pmtiles"/);
  assert.equal(existsSync(legacyVerifierAarPath), false);
  assert.ok(
    readFileSync(proguardPath, "utf8").includes(
      RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE,
    ),
  );
  assert.equal(
    readFileSync(join(sourceRoot, "res/mipmap-mdpi/ic_launcher.png"), "utf8"),
    "launcher icon",
  );
  assert.equal(
    readFileSync(
      join(sourceRoot, "res/values/correplatano_splash_color.xml"),
      "utf8",
    ),
    ANDROID_SPLASH_COLOR,
  );
  assert.equal(
    readFileSync(
      join(sourceRoot, "res/values-v31/correplatano_splash_theme.xml"),
      "utf8",
    ),
    ANDROID_MODERN_SPLASH_THEME,
  );
});

await test("excludes credential and application domains from backup and transfer", () => {
  for (const domain of [
    "root",
    "file",
    "database",
    "sharedpref",
    "external",
    "device_root",
    "device_file",
    "device_database",
    "device_sharedpref",
  ]) {
    assert.equal(
      ANDROID_BACKUP_RULES.match(
        new RegExp(`<exclude domain="${domain}" path="\\." />`, "g"),
      )?.length,
      2,
    );
  }
});
