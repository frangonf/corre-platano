import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export const RUSTLS_PLATFORM_VERIFIER_MAVEN_URL =
  "https://github.com/rustls/rustls-platform-verifier/raw/maven-archive/android-release-support/maven/";
export const RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE =
  "-keep, includedescriptorclasses class org.rustls.platformverifier.** { *; }";

// The permission-usage screen can open before the WebView exists.
function privacyText(locale: string) {
  const catalog = JSON.parse(
    readFileSync(
      new URL("../messages/" + locale + ".json", import.meta.url),
      "utf8",
    ),
  ) as { v_health_help: string };
  return JSON.stringify(catalog.v_health_help);
}
export const ANDROID_WORKOUT_INBOX = `package com.frangonf.correplatano

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import android.health.connect.*
import android.health.connect.datatypes.ExerciseSessionRecord
import android.health.connect.datatypes.ExerciseSessionType
import android.os.OutcomeReceiver
import java.time.Instant

class ExercisePrivacy: Activity() {
  override fun onCreate(state: android.os.Bundle?) {
    super.onCreate(state)
    val content = android.widget.TextView(this).apply {
      setPadding(48,120,48,120)
      textSize = 18f
      text = when (java.util.Locale.getDefault().language) {
        "es" -> ${privacyText("es")}
        "gl" -> ${privacyText("gl")}
        else -> ${privacyText("en")}
      }
    }
    setContentView(android.widget.ScrollView(this).apply { addView(content) })
  }
}

private const val EXERCISE = "android.permission.health.READ_EXERCISE"

@TauriPlugin(permissions=[Permission(strings=[EXERCISE],alias="exercise")])
class WorkoutInbox(private val activity: Activity): Plugin(activity) {
  @Command
  fun sessions(invoke: Invoke) {
    if (android.os.Build.VERSION.SDK_INT < 34) { invoke.reject("Unsupported"); return }
    if (activity.checkSelfPermission(EXERCISE) == 0) readSessions(invoke)
    else requestPermissionForAlias("exercise",invoke,"readSessions")
  }

  @PermissionCallback
  fun readSessions(invoke: Invoke) {
    if (android.os.Build.VERSION.SDK_INT < 34 || activity.checkSelfPermission(EXERCISE) != 0) {
      invoke.reject("Permission unavailable")
      return
    }
    try { SessionReader.read(activity,invoke) }
    catch (e:Exception) { invoke.reject("Exercise data unavailable") }
  }

  private val prefs = activity.getSharedPreferences("workout-inbox", 0)
  private val resolver = activity.contentResolver
  private val read = Intent.FLAG_GRANT_READ_URI_PERMISSION
  private fun current() = prefs.getString("folder", null)?.let(Uri::parse)

  @Command
  fun choose(invoke: Invoke) {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
    intent.addFlags(read or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    startActivityForResult(invoke, intent, "selected")
  }

  private fun release(uri: Uri) {
    runCatching { resolver.releasePersistableUriPermission(uri, read) }
  }

  @ActivityCallback
  fun selected(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) {
      invoke.resolve(JSObject().apply { put("cancelled", true) })
      return
    }
    try {
      val old = current()
      resolver.takePersistableUriPermission(uri, read)
      prefs.edit().putString("folder", uri.toString()).apply()
      if (old != null && old != uri) release(old)
      scan(invoke)
    } catch (e: Exception) { invoke.reject("Folder permission unavailable") }
  }

  @Command
  fun disconnect(invoke: Invoke) {
    current()?.let(::release)
    prefs.edit().remove("folder").apply()
    invoke.resolve(JSObject())
  }

  @Command
  fun scan(invoke: Invoke) {
    val folder = current()
    if (folder == null) { invoke.resolve(JSObject()); return }
    Thread {
      try {
        val files = mutableListOf<String>()
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(folder, DocumentsContract.getTreeDocumentId(folder))
        val fields = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        resolver.query(children, fields, null, null, null)?.use { cursor ->
          while (cursor.moveToNext()) {
            val name = cursor.getString(1) ?: continue
            if (name.substringAfterLast('.').lowercase() in listOf("fit","gpx","tcx")) {
              check(files.size < 512)
              files.add(DocumentsContract.buildDocumentUriUsingTree(folder, cursor.getString(0)).toString())
            }
          }
        } ?: error("No folder")
        invoke.resolve(JSObject().apply { put("files", JSArray.from(files.toTypedArray())) })
      } catch (e: Exception) { invoke.reject("Could not read workout folder") }
    }.start()
  }
}

@android.annotation.TargetApi(34)
private object SessionReader {
  fun read(activity: Activity, invoke: Invoke) {
    val now = Instant.now()
    val from = now.minusSeconds(28L * 86400)
    val manager = checkNotNull(activity.getSystemService(HealthConnectManager::class.java))
    val request = ReadRecordsRequestUsingFilters.Builder(ExerciseSessionRecord::class.java)
      .setTimeRangeFilter(TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(now).build())
      .setAscending(false).setPageSize(100).build()
    manager.readRecords(request,activity.mainExecutor,object: OutcomeReceiver<ReadRecordsResponse<ExerciseSessionRecord>,HealthConnectException> {
      override fun onError(error: HealthConnectException) { invoke.reject("Exercise data unavailable") }
      override fun onResult(result: ReadRecordsResponse<ExerciseSessionRecord>) {
        try {
          val sessions = result.records.mapNotNull { record ->
            val kind = when (record.exerciseType) {
              ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING, ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING_TREADMILL -> "running"
              ExerciseSessionType.EXERCISE_SESSION_TYPE_WALKING -> "walking"
              else -> return@mapNotNull null
            }
            val elapsed = java.time.Duration.between(record.startTime,record.endTime).seconds
            if (elapsed < 1 || record.endTime > now || record.startTime < from) return@mapNotNull null
            val start = record.startTime.atOffset(record.startZoneOffset)
            JSObject().apply {
              put("key",record.metadata.id)
              put("source",record.metadata.dataOrigin.packageName)
              put("localDate",start.toLocalDate().toString())
              put("localTime",start.toLocalTime().toString().take(5))
              put("sport",kind)
              put("durationSeconds",elapsed)
              put("startTimeUtc",record.startTime.epochSecond)
              put("endTimeUtc",record.endTime.epochSecond)
            }
          }
          invoke.resolve(JSObject().apply { put("sessions", JSArray.from(sessions.toTypedArray())) })
        } catch (e:Exception) { invoke.reject("Unreadable exercise data") }
      }
    })
  }
}
`;

export const ANDROID_NATIVE_PLATFORM_BRIDGE = `package com.frangonf.correplatano

import android.content.Context

object NativePlatform {
  external fun initialize(context: Context)
}
`;

export const ANDROID_BUNDLED_MAP_BRIDGE = `package com.frangonf.correplatano

import android.content.Context
import java.io.File
import java.io.FileOutputStream
import java.security.DigestInputStream
import java.security.MessageDigest

object BundledMap {
  private data class Asset(
    val asset: String,
    val destination: String,
    val marker: String,
    val staging: String,
    val expectedBytes: Long,
    val expectedSha256: String,
  )

  private val assets = listOf(
    Asset(
      "maps/galicia-s6.pmtiles",
      "bundled.pmtiles",
      "bundled.sha256",
      ".bundled-installing.pmtiles",
      120246929L,
      "d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9",
    ),
    Asset(
      "maps/galicia-mdt25-terrain.pmtiles",
      "bundled-terrain.pmtiles",
      "bundled-terrain.sha256",
      ".bundled-terrain-installing.pmtiles",
      118359490L,
      "170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6",
    ),
  )

  fun prepare(context: Context) {
    val root = File(context.applicationInfo.dataDir, "map-packs")
    root.mkdirs()
    assets.forEach { asset -> prepareAsset(context, root, asset) }
  }

  private fun prepareAsset(context: Context, root: File, asset: Asset) {
    val destination = File(root, asset.destination)
    val marker = File(root, asset.marker)
    if (
      destination.length() == asset.expectedBytes &&
      marker.takeIf { it.isFile }?.readText() == asset.expectedSha256
    ) return

    val staging = File(root, asset.staging)
    staging.delete()
    val digest = MessageDigest.getInstance("SHA-256")
    context.assets.open(asset.asset).use { input ->
      DigestInputStream(input, digest).use { verified ->
        FileOutputStream(staging).use { output ->
          verified.copyTo(output)
          output.fd.sync()
        }
      }
    }
    val sha256 = digest.digest().joinToString("") { byte -> "%02x".format(byte) }
    check(staging.length() == asset.expectedBytes && sha256 == asset.expectedSha256) {
      "Bundled Galicia map asset failed integrity validation: \${asset.asset}"
    }
    // Android renames on the same filesystem, replacing an older map in place.
    check(staging.renameTo(destination)) {
      "Bundled Galicia map asset activation failed: \${asset.asset}"
    }
    marker.writeText(asset.expectedSha256)
  }
}
`;

export const ANDROID_BACKUP_RULES = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
        <exclude domain="device_root" path="." />
        <exclude domain="device_file" path="." />
        <exclude domain="device_database" path="." />
        <exclude domain="device_sharedpref" path="." />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
        <exclude domain="device_root" path="." />
        <exclude domain="device_file" path="." />
        <exclude domain="device_database" path="." />
        <exclude domain="device_sharedpref" path="." />
    </device-transfer>
</data-extraction-rules>
`;

export const ANDROID_SPLASH_BACKGROUND = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/correplatano_splash_background" />
    <item android:drawable="@mipmap/ic_launcher_foreground" android:gravity="center" />
</layer-list>
`;

export const ANDROID_SPLASH_COLOR = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="correplatano_splash_background">#0c0a09</color>
</resources>
`;

export const ANDROID_LEGACY_SPLASH_THEME = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.corre_platano.Splash" parent="Theme.corre_platano">
        <item name="android:windowBackground">@drawable/correplatano_splash_background</item>
    </style>
</resources>
`;

export const ANDROID_MODERN_SPLASH_THEME = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.corre_platano.Splash" parent="Theme.corre_platano">
        <item name="android:windowSplashScreenBackground">@color/correplatano_splash_background</item>
        <item name="android:windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
    </style>
</resources>
`;

const BACKUP_ATTRIBUTES = {
  allowBackup: "false",
  fullBackupContent: "false",
  dataExtractionRules: "@xml/backup_rules",
} as const;

export function addAndroidBackEventBridge(activity: string): string {
  let configured = activity.replace(
    /^\s*override val handleBackNavigation: Boolean = (?:true|false)\s*\n/m,
    "",
  );
  const classDeclaration = /^class MainActivity : TauriActivity\(\) \{$/m;
  const classMatch = classDeclaration.exec(configured);
  if (classMatch === null) {
    throw new Error("Generated Android MainActivity declaration is missing.");
  }

  for (const importLine of [
    "import android.webkit.WebView",
    "import androidx.activity.OnBackPressedCallback",
  ]) {
    if (!configured.includes(importLine)) {
      const classIndex = configured.search(classDeclaration);
      configured = `${configured.slice(0, classIndex)}${importLine}\n${configured.slice(classIndex)}`;
    }
  }
  if (configured.includes("corre-platano:android-back")) return configured;

  const bridge = `  override fun onWebViewCreate(webView: WebView) {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val script = """(() => { const event = new Event("corre-platano:android-back", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })()"""
        webView.evaluateJavascript(script) { handled ->
          if (!handled.contains("true")) {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      }
    })
  }
`;
  return configured.replace(classDeclaration, `$&\n${bridge}`);
}

export function addAndroidNativeInitialization(activity: string): string {
  const beforeTauri = "BundledMap.prepare(applicationContext)";
  const afterTauri = ["NativePlatform.initialize(applicationContext)"];
  const initialization = [beforeTauri, ...afterTauri];
  // Since tao 0.38, `super.onCreate(...)` (TauriActivity -> WryActivity -> tao
  // `ndk_glue::onCreate`) already calls `ndk_context::initialize_android_context`
  // with the application context, and `ndk-context` 0.1.1 asserts
  // `previous.is_none()` on a second initialization. The keyring store reads the
  // context through `ndk_context::android_context()` when it is used, so the
  // `io.crates.keyring.Keyring.initializeNdkContext` bridge must not be called.
  // Strip it from activities configured before that change.
  const superseded = [
    "io.crates.keyring.Keyring.initializeNdkContext(applicationContext)",
  ];
  const withoutLines = (source: string, lines: string[]) =>
    source
      .split("\n")
      .filter((line) => !lines.includes(line.trim()))
      .join("\n");

  const migrated = superseded.some((line) => activity.includes(line))
    ? withoutLines(activity, superseded)
    : activity;
  if (initialization.every((line) => migrated.includes(line))) return migrated;

  const unconfigured = withoutLines(migrated, initialization);
  const superCall = /^(\s*)super\.onCreate\(savedInstanceState\)$/m;
  if (!superCall.test(unconfigured)) {
    throw new Error(
      "Generated Android MainActivity has no super.onCreate(savedInstanceState) call.",
    );
  }

  return unconfigured.replace(superCall, (_, indentation: string) =>
    [
      `${indentation}${beforeTauri}`,
      `${indentation}super.onCreate(savedInstanceState)`,
      ...afterTauri.map((line) => `${indentation}${line}`),
    ].join("\n"),
  );
}

/**
 * Keep the WebView inside system bars, cutouts and the Android keyboard.
 *
 * Android 15+ draws apps edge-to-edge and no longer resizes the window when
 * `adjustResize` is requested, so the WebView must shrink by the IME inset
 * itself. The native resize keeps the layout viewport equal to the visible
 * area, which stops the whole page from panning and lets the composer sit on
 * top of the keyboard.
 *
 * `SOFT_INPUT_ADJUST_NOTHING` is only available since API 30; older devices
 * keep the manifest `adjustResize` behaviour.
 */
export function addAndroidKeyboardHandling(activity: string): string {
  let configured = activity;
  const classDeclaration = /^class MainActivity : TauriActivity\(\) \{$/m;
  if (!classDeclaration.test(configured)) {
    throw new Error("Generated Android MainActivity declaration is missing.");
  }
  for (const importLine of [
    "import android.os.Build",
    "import android.view.ViewGroup",
    "import android.view.WindowManager",
    "import androidx.core.view.ViewCompat",
    "import androidx.core.view.WindowInsetsCompat",
  ]) {
    if (configured.includes(importLine)) continue;
    const classIndex = configured.search(classDeclaration);
    configured = `${configured.slice(0, classIndex)}${importLine}\n${configured.slice(classIndex)}`;
  }

  const softInputMarker = "corre-platano:soft-input";
  if (!configured.includes(softInputMarker)) {
    const superCall = /^(\s*)super\.onCreate\(savedInstanceState\)$/m;
    if (!superCall.test(configured)) {
      throw new Error(
        "Generated Android MainActivity has no super.onCreate(savedInstanceState) call.",
      );
    }
    configured = configured.replace(superCall, (_, indentation: string) =>
      [
        `${indentation}super.onCreate(savedInstanceState)`,
        `${indentation}// ${softInputMarker}`,
        `${indentation}if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {`,
        `${indentation}  window.setSoftInputMode(`,
        `${indentation}    WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING or`,
        `${indentation}      WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED,`,
        `${indentation}  )`,
        `${indentation}}`,
      ].join("\n"),
    );
  }

  // Match the WebView background behind the transparent system bars in light mode too.
  const barsMarker = "corre-platano:system-bars";
  if (!configured.includes(barsMarker)) {
    const marker = /^([ \t]*)\/\/ corre-platano:soft-input$/m;
    if (!marker.test(configured)) {
      throw new Error("Generated Android soft input hook is missing.");
    }
    configured = configured.replace(marker, (line, indent: string) =>
      [
        `${indent}// ${barsMarker}`,
        `${indent}window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(0xFF0C0A09.toInt()))`,
        `${indent}androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).apply {`,
        `${indent}  isAppearanceLightStatusBars = false`,
        `${indent}  isAppearanceLightNavigationBars = false`,
        `${indent}}`,
        line,
      ].join("\n"),
    );
  }

  const insetsMarker = "corre-platano:keyboard-insets";
  const webViewCreate =
    /^([ \t]*)override fun onWebViewCreate\(webView: WebView\) \{$/m;
  const match = webViewCreate.exec(configured);
  if (!match) {
    throw new Error(
      "Generated Android back bridge has no onWebViewCreate hook to size the WebView.",
    );
  }
  // Replace only our generated listener, including the previous keyboard-only version.
  const listener =
    /^[ \t]*\/\/ corre-platano:keyboard-insets\n[ \t]*ViewCompat\.setOnApplyWindowInsetsListener\(webView\)[\s\S]*?\n[ \t]*insets\n[ \t]*\}/m;
  if (configured.includes(insetsMarker) && !listener.test(configured)) {
    throw new Error("Unrecognized generated Android insets listener.");
  }
  const indentation = match[1] ?? "";
  const body = [
    `${indentation}  // ${insetsMarker}`,
    `${indentation}  ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->`,
    `${indentation}    val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())`,
    `${indentation}    val bottom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {`,
    `${indentation}      maxOf(bars.bottom, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)`,
    `${indentation}    } else bars.bottom`,
    `${indentation}    val params = view.layoutParams as? ViewGroup.MarginLayoutParams`,
    `${indentation}    if (params != null && (params.leftMargin != bars.left || params.topMargin != bars.top ||`,
    `${indentation}        params.rightMargin != bars.right || params.bottomMargin != bottom)) {`,
    `${indentation}      params.setMargins(bars.left, bars.top, bars.right, bottom)`,
    `${indentation}      view.layoutParams = params`,
    `${indentation}    }`,
    `${indentation}    insets`,
    `${indentation}  }`,
  ].join("\n");
  configured = configured.includes(insetsMarker)
    ? configured.replace(listener, body)
    : configured.replace(webViewCreate, `${match[0]}\n${body}`);

  return configured;
}

export function resolveRustlsPlatformVerifierVersion(
  metadataJson: string,
): string {
  const metadata = JSON.parse(metadataJson) as {
    packages?: Array<{
      name?: string;
      version?: string;
    }>;
  };
  const androidPackage = metadata.packages?.find(
    ({ name }) => name === "rustls-platform-verifier-android",
  );
  if (!androidPackage?.version) {
    throw new Error(
      "Cargo metadata has no rustls-platform-verifier-android package.",
    );
  }

  return androidPackage.version;
}

export function addRustlsPlatformVerifierRepository(build: string): string {
  if (build.includes(RUSTLS_PLATFORM_VERIFIER_MAVEN_URL)) return build;
  const allProjectsRepositories =
    /(^allprojects\s*\{\s*\n\s*repositories\s*\{)/m;
  if (!allProjectsRepositories.test(build)) {
    throw new Error(
      "Generated Android root build has no allprojects repositories block.",
    );
  }
  const repository = [
    "        maven {",
    `            url = uri("${RUSTLS_PLATFORM_VERIFIER_MAVEN_URL}")`,
    "            content {",
    '                includeGroup("org.rustls")',
    "            }",
    "        }",
  ].join("\n");
  return build.replace(allProjectsRepositories, `$1\n${repository}`);
}

export function addRustlsPlatformVerifierDependency(
  build: string,
  version: string,
): string {
  const dependency = `implementation("org.rustls:rustls-platform-verifier:${version}")`;
  if (build.includes(dependency)) return build;
  const existing =
    /^\s*implementation\((?:files\("libs\/rustls-platform-verifier\.aar"\)|"org\.rustls:rustls-platform-verifier:[^"]+")\)\s*$/m;
  if (existing.test(build)) {
    return build.replace(existing, `    ${dependency}`);
  }
  if (!/^dependencies \{$/m.test(build)) {
    throw new Error("Generated Android app build has no dependencies block.");
  }
  return build.replace(
    /^dependencies \{$/m,
    `dependencies {\n    ${dependency}`,
  );
}

export function addRustlsPlatformVerifierProguardRule(
  proguard: string,
): string {
  if (proguard.includes(RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE)) {
    return proguard;
  }
  const separator =
    proguard.length === 0 || proguard.endsWith("\n") ? "" : "\n";
  return `${proguard}${separator}${RUSTLS_PLATFORM_VERIFIER_PROGUARD_RULE}\n`;
}

export function addPmtilesNoCompress(build: string): string {
  const noCompress = 'noCompress += "pmtiles"';
  if (build.includes(noCompress)) return build;
  if (!/^android \{$/m.test(build)) {
    throw new Error("Generated Android app build has no android block.");
  }
  return build.replace(
    /^android \{$/m,
    `android {\n    androidResources {\n        ${noCompress}\n    }`,
  );
}

export function hardenAndroidManifest(manifest: string): string {
  const application = manifest.match(/<application\b[^>]*>/)?.[0];
  if (!application) {
    throw new Error("Generated Android manifest has no <application> element.");
  }

  let hardened = application;
  for (const [name, value] of Object.entries(BACKUP_ATTRIBUTES)) {
    const existing = new RegExp(`\\sandroid:${name}="[^"]*"`);
    hardened = existing.test(hardened)
      ? hardened.replace(existing, ` android:${name}="${value}"`)
      : hardened.replace(
          "<application",
          `<application\n        android:${name}="${value}"`,
        );
  }

  let configured = manifest.replace(application, hardened);
  const activity = configured.match(
    /<activity\b(?=[^>]*android:name="\.MainActivity")[^>]*>/,
  )?.[0];
  if (activity) {
    let activityTag = activity;
    const theme = 'android:theme="@style/Theme.corre_platano.Splash"';
    activityTag = /\sandroid:theme="[^"]*"/.test(activityTag)
      ? activityTag.replace(/\sandroid:theme="[^"]*"/, ` ${theme}`)
      : activityTag.replace("<activity", `<activity\n            ${theme}`);
    const softInput = 'android:windowSoftInputMode="adjustResize"';
    activityTag = /\sandroid:windowSoftInputMode="[^"]*"/.test(activityTag)
      ? activityTag.replace(
          /\sandroid:windowSoftInputMode="[^"]*"/,
          ` ${softInput}`,
        )
      : activityTag.replace("<activity", `<activity\n            ${softInput}`);
    configured = configured.replace(activity, activityTag);
  }

  if (!configured.includes("android.permission.health.READ_EXERCISE"))
    configured = configured.replace(
      "<application",
      `<uses-permission android:name="android.permission.health.READ_EXERCISE" />
    <application`,
    );
  if (!configured.includes(".ExercisePrivacy"))
    configured = configured.replace(
      "</application>",
      `<activity android:name=".ExercisePrivacy" android:exported="true" android:permission="android.permission.START_VIEW_PERMISSION_USAGE">
            <intent-filter>
                <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />
                <category android:name="android.intent.category.HEALTH_PERMISSIONS" />
            </intent-filter>
        </activity>
    </application>`,
    );
  return addPhoneRecorder(configured);
}

function addPhoneRecorder(manifest: string) {
  let configured = manifest;
  for (const permission of [
    "ACCESS_COARSE_LOCATION",
    "ACCESS_FINE_LOCATION",
    "POST_NOTIFICATIONS",
    "FOREGROUND_SERVICE",
    "FOREGROUND_SERVICE_LOCATION",
    "FOREGROUND_SERVICE_CONNECTED_DEVICE",
    "BLUETOOTH_CONNECT",
  ]) {
    const name = `android.permission.${permission}`;
    if (!configured.includes(`android:name="${name}"`))
      configured = configured.replace(
        "<application",
        `<uses-permission android:name="${name}" />\n    <application`,
      );
  }
  if (!configured.includes('android:name="android.permission.BLUETOOTH"'))
    configured = configured.replace(
      "<application",
      '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />\n    <application',
    );
  if (!configured.includes('android:name="android.hardware.bluetooth_le"'))
    configured = configured.replace(
      "<application",
      '<uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />\n    <application',
    );
  if (!configured.includes('android:name="android.hardware.location.gps"'))
    configured = configured.replace(
      "<application",
      '<uses-feature android:name="android.hardware.location.gps" android:required="false" />\n    <application',
    );
  configured = configured.replace(
    '<service android:name=".RecordingService" android:exported="false" android:foregroundServiceType="location" />',
    '<service android:name=".RecordingService" android:exported="false" android:foregroundServiceType="location|connectedDevice" />',
  );
  if (!configured.includes('android:name=".RecordingService"'))
    configured = configured.replace(
      "</application>",
      '<service android:name=".RecordingService" android:exported="false" android:foregroundServiceType="location|connectedDevice" />\n    </application>',
    );
  return configured;
}

// The foreground service outlives the WebView, including during screen lock.
export function installRecorderSources(directory: string) {
  const sources = [
    "RecordingService",
    "RecordingJournal",
    "RecorderPlugin",
    "HeartSensor",
  ];
  const update = (name: string, source: string) => {
    const path = resolve(directory, name + ".kt");
    if (!existsSync(path) || readFileSync(path, "utf8") !== source)
      writeFileSync(path, source);
  };
  for (const name of sources) {
    update(
      name,
      readFileSync(
        new URL(
          "../src-tauri/src/recording/android/" + name + ".kt",
          import.meta.url,
        ),
        "utf8",
      ),
    );
  }
  function words(language: string) {
    const catalog = JSON.parse(
      readFileSync(
        new URL("../messages/" + language + ".json", import.meta.url),
        "utf8",
      ),
    ) as Record<string, string>;
    return [
      "title",
      "running",
      "paused",
      "searching",
      "lap",
      "pause",
      "resume",
      "finish",
    ]
      .map((suffix) => {
        const key = "phone_" + suffix;
        const word = catalog[key];
        if (!word) throw new Error("Missing recorder message " + key);
        return `"${key}" to ${JSON.stringify(word).replaceAll("$", "\\$")}`;
      })
      .join(",\n    ");
  }
  update(
    "RecordingWords",
    `package com.frangonf.correplatano

private val recordingWords = when (java.util.Locale.getDefault().language) {
    "es" -> mapOf(${words("es")})
    "gl" -> mapOf(${words("gl")})
    else -> mapOf(${words("en")})
}
internal fun recordingText(key: String) = recordingWords.getValue(key)
`,
  );
}

export function configureGeneratedAndroidProject(
  projectRoot = process.cwd(),
  rustlsPlatformVerifierVersion?: string,
): boolean {
  const manifestPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/AndroidManifest.xml",
  );
  if (!existsSync(manifestPath)) return false;

  const original = readFileSync(manifestPath, "utf8");
  const hardened = hardenAndroidManifest(original);
  if (hardened !== original) writeFileSync(manifestPath, hardened);

  const activityPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/java/com/frangonf/correplatano/MainActivity.kt",
  );
  if (!existsSync(activityPath)) {
    throw new Error(
      `Generated Android MainActivity is missing at ${activityPath}.`,
    );
  }
  const originalActivity = readFileSync(activityPath, "utf8");
  const configuredActivity = addAndroidKeyboardHandling(
    addAndroidNativeInitialization(addAndroidBackEventBridge(originalActivity)),
  );
  if (configuredActivity !== originalActivity) {
    writeFileSync(activityPath, configuredActivity);
  }

  installRecorderSources(dirname(activityPath));
  const inboxPath = resolve(dirname(activityPath), "WorkoutInbox.kt");
  if (
    !existsSync(inboxPath) ||
    readFileSync(inboxPath, "utf8") !== ANDROID_WORKOUT_INBOX
  )
    writeFileSync(inboxPath, ANDROID_WORKOUT_INBOX);
  const bundledMapPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/java/com/frangonf/correplatano/BundledMap.kt",
  );
  if (
    !existsSync(bundledMapPath) ||
    readFileSync(bundledMapPath, "utf8") !== ANDROID_BUNDLED_MAP_BRIDGE
  ) {
    writeFileSync(bundledMapPath, ANDROID_BUNDLED_MAP_BRIDGE);
  }

  const nativePlatformPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/java/com/frangonf/correplatano/NativePlatform.kt",
  );
  if (
    !existsSync(nativePlatformPath) ||
    readFileSync(nativePlatformPath, "utf8") !== ANDROID_NATIVE_PLATFORM_BRIDGE
  ) {
    writeFileSync(nativePlatformPath, ANDROID_NATIVE_PLATFORM_BRIDGE);
  }

  rmSync(
    resolve(
      projectRoot,
      "src-tauri/gen/android/app/src/main/java/io/crates/keyring/Keyring.kt",
    ),
    { force: true },
  );

  if (!rustlsPlatformVerifierVersion) {
    throw new Error(
      "The rustls platform verifier Android version could not be resolved.",
    );
  }
  const rootBuildPath = resolve(
    projectRoot,
    "src-tauri/gen/android/build.gradle.kts",
  );
  if (!existsSync(rootBuildPath)) {
    throw new Error(
      `Generated Android root build is missing at ${rootBuildPath}.`,
    );
  }
  const originalRootBuild = readFileSync(rootBuildPath, "utf8");
  const configuredRootBuild =
    addRustlsPlatformVerifierRepository(originalRootBuild);
  if (configuredRootBuild !== originalRootBuild) {
    writeFileSync(rootBuildPath, configuredRootBuild);
  }

  const buildPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/build.gradle.kts",
  );
  if (!existsSync(buildPath)) {
    throw new Error(`Generated Android app build is missing at ${buildPath}.`);
  }
  const originalBuild = readFileSync(buildPath, "utf8");
  const configuredBuild = addPmtilesNoCompress(
    addRustlsPlatformVerifierDependency(
      originalBuild,
      rustlsPlatformVerifierVersion,
    ),
  );
  if (configuredBuild !== originalBuild)
    writeFileSync(buildPath, configuredBuild);

  const legacyVerifierDestination = resolve(
    projectRoot,
    "src-tauri/gen/android/app/libs/rustls-platform-verifier.aar",
  );
  rmSync(legacyVerifierDestination, { force: true });

  const proguardPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/proguard-rules.pro",
  );
  const originalProguard = existsSync(proguardPath)
    ? readFileSync(proguardPath, "utf8")
    : "";
  const configuredProguard =
    addRustlsPlatformVerifierProguardRule(originalProguard);
  if (!existsSync(proguardPath) || configuredProguard !== originalProguard) {
    writeFileSync(proguardPath, configuredProguard);
  }

  const rulesPath = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/res/xml/backup_rules.xml",
  );
  mkdirSync(dirname(rulesPath), { recursive: true });
  if (
    !existsSync(rulesPath) ||
    readFileSync(rulesPath, "utf8") !== ANDROID_BACKUP_RULES
  ) {
    writeFileSync(rulesPath, ANDROID_BACKUP_RULES);
  }

  const resourceRoot = resolve(
    projectRoot,
    "src-tauri/gen/android/app/src/main/res",
  );
  const splashResources = new Map([
    ["drawable/correplatano_splash_background.xml", ANDROID_SPLASH_BACKGROUND],
    ["values/correplatano_splash_color.xml", ANDROID_SPLASH_COLOR],
    ["values/correplatano_splash_theme.xml", ANDROID_LEGACY_SPLASH_THEME],
    ["values-v31/correplatano_splash_theme.xml", ANDROID_MODERN_SPLASH_THEME],
  ]);
  for (const [relativePath, contents] of splashResources) {
    const path = resolve(resourceRoot, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    if (!existsSync(path) || readFileSync(path, "utf8") !== contents) {
      writeFileSync(path, contents);
    }
  }

  const iconRoot = resolve(projectRoot, "src-tauri/icons/android");
  if (!existsSync(iconRoot)) {
    throw new Error(`Android icon sources are missing at ${iconRoot}.`);
  }
  for (const directory of readdirSync(iconRoot, { withFileTypes: true })) {
    if (!directory.isDirectory()) continue;
    const sourceDirectory = resolve(iconRoot, directory.name);
    const targetDirectory = resolve(resourceRoot, directory.name);
    mkdirSync(targetDirectory, { recursive: true });
    for (const icon of readdirSync(sourceDirectory, { withFileTypes: true })) {
      if (!icon.isFile()) continue;
      const source = resolve(sourceDirectory, icon.name);
      const target = resolve(targetDirectory, icon.name);
      if (
        !existsSync(target) ||
        !readFileSync(source).equals(readFileSync(target))
      ) {
        copyFileSync(source, target);
      }
    }
  }
  return true;
}
