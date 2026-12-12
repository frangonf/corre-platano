import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  constants,
  copyFileSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute } from "node:path";
import {
  assertFirebaseApk,
  distributionBuildEnv,
} from "./android-distribute.ts";

const unsigned =
  "src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release-unsigned.apk";

export function releaseEnvironment(env: NodeJS.ProcessEnv) {
  const clean = distributionBuildEnv(env);
  // An explicit zero takes precedence over Vite .env files.
  clean.VITE_ENABLE_PROBES = "0";
  for (const key of Object.keys(clean)) {
    if (key.startsWith("CORRE_PLATANO_RELEASE_")) delete clean[key];
  }
  return clean;
}

export function inspectRelease(
  badging: string,
  manifest: string,
  entries: string,
  identifier: string,
) {
  assertFirebaseApk(badging, identifier);
  const version = Number(
    badging.match(/^package: .*versionCode='(\d+)'/mu)?.[1],
  );
  if (!Number.isSafeInteger(version) || version <= 0)
    throw new Error("Missing Android version code");
  for (const property of [
    "allowBackup",
    "fullBackupContent",
    "usesCleartextTraffic",
  ]) {
    const line = manifest
      .split("\n")
      .find((row) => row.includes("android:" + property + "("));
    if (!line?.trimEnd().endsWith("=(type 0x12)0x0"))
      throw new Error("Expected disabled " + property);
  }
  if (
    !manifest.includes("android:dataExtractionRules(") ||
    manifest.includes("android:debuggable(") ||
    badging.includes("application-debuggable")
  )
    throw new Error("Debug build or missing data extraction policy");
  const files = entries.trim().split(/\r?\n/u);
  if (
    files.some((file) =>
      /(?:^|\/)(?:\.env(?:\..*)?|zepp-files|fixtures|originals)(?:\/|$)|\.(?:fit|jks|keystore|p12|sqlite3?|correplatano-backup)$/iu.test(
        file,
      ),
    )
  )
    throw new Error("Unexpected private file in APK");
  for (const name of ["galicia-s6", "galicia-mdt25-terrain"]) {
    if (!files.includes("assets/maps/" + name + ".pmtiles"))
      throw new Error("Missing offline pack " + name);
  }
  return version;
}

export function signerFingerprint(report: string) {
  const matches = [
    ...report.matchAll(
      /^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})\s*$/gimu,
    ),
  ];
  if (matches.length !== 1)
    throw new Error("Expected exactly one verified signer");
  return matches[0][1].toLowerCase();
}

export function assertUpgrade(
  previous: { version: number; cert: string },
  next: { version: number; cert: string },
) {
  if (previous.cert !== next.cert)
    throw new Error("Signing certificate changed");
  if (next.version <= previous.version)
    throw new Error("Increment the Android version code before upgrading");
}

async function release() {
  const rehearsal = process.argv.includes("--rehearse");
  const env = releaseEnvironment(process.env);
  const sdk = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error("Android SDK not configured");
  const tools = join(sdk, "build-tools", "36.0.0");
  const signer = join(tools, "apksigner");
  const config = JSON.parse(
    readFileSync("src-tauri/tauri.conf.json", "utf8"),
  ) as { identifier: string; version: string };
  const inspect = (path: string) => {
    const dump = (...args: string[]) =>
      execFileSync(join(tools, "aapt"), args, {
        encoding: "utf8",
        env,
        maxBuffer: 8 * 1024 * 1024,
      });
    return inspectRelease(
      dump("dump", "badging", path),
      dump("dump", "xmltree", path, "AndroidManifest.xml"),
      dump("list", path),
      config.identifier,
    );
  };
  const cert = (path: string) =>
    signerFingerprint(
      execFileSync(signer, ["verify", "--print-certs", path], {
        env,
        encoding: "utf8",
      }),
    );
  const previous = process.env.CORRE_PLATANO_RELEASE_PREVIOUS;
  const pinned = process.env.CORRE_PLATANO_RELEASE_CERT_SHA256?.replaceAll(
    ":",
    "",
  ).toLowerCase();
  const alias = rehearsal
    ? "rehearsal"
    : process.env.CORRE_PLATANO_RELEASE_ALIAS;
  const ownerKey = process.env.CORRE_PLATANO_RELEASE_KEYSTORE;
  if (
    !alias ||
    (!rehearsal && (!ownerKey || !pinned || !/^[a-f0-9]{64}$/u.test(pinned)))
  )
    throw new Error(
      "Configure the external keystore, alias and certificate fingerprint",
    );
  if (!rehearsal && ownerKey) {
    const path = relative(realpathSync("."), realpathSync(ownerKey));
    if (!path.startsWith("../") && !isAbsolute(path))
      throw new Error("Store the signing key outside the checkout");
  }
  if (
    !rehearsal &&
    !previous &&
    process.env.CORRE_PLATANO_RELEASE_FIRST !== "1"
  )
    throw new Error(
      "Select the previous signed APK or explicitly declare the first release",
    );
  const prior =
    !rehearsal && previous
      ? { version: inspect(previous), cert: cert(previous) }
      : undefined;
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { env, stdio: "inherit" });
  for (const task of ["map:galicia:prepare", "map:galicia:terrain:prepare"])
    run("mise", ["run", task]);
  // Never pick up an earlier candidate if Gradle changes its output path.
  rmSync(unsigned, { force: true });
  run(process.execPath, [
    "scripts/run-android.ts",
    "pnpm",
    "tauri",
    "android",
    "build",
    "--apk",
    "--split-per-abi",
    "--target",
    "aarch64",
  ]);
  const version = inspect(unsigned);
  const work = mkdtempSync(join(tmpdir(), "corre-sign-"));
  try {
    const key = rehearsal ? join(work, "rehearsal.p12") : ownerKey!;
    const signEnv = { ...env, CP_TEMP_PASS: randomBytes(32).toString("hex") };
    if (rehearsal)
      execFileSync(
        "keytool",
        [
          "-genkeypair",
          "-alias",
          alias,
          "-keyalg",
          "RSA",
          "-keysize",
          "3072",
          "-validity",
          "2",
          "-dname",
          "CN=Disposable rehearsal",
          "-keystore",
          key,
          "-storetype",
          "PKCS12",
          "-storepass:env",
          "CP_TEMP_PASS",
        ],
        { env: signEnv, stdio: "inherit" },
      );
    const signed = join(work, "signed.apk");
    execFileSync(
      signer,
      [
        "sign",
        "--ks",
        key,
        "--ks-key-alias",
        alias,
        ...(rehearsal ? ["--ks-pass", "env:CP_TEMP_PASS"] : []),
        "--out",
        signed,
        unsigned,
      ],
      { env: signEnv, stdio: "inherit" },
    );
    const fingerprint = cert(signed);
    if (!rehearsal && fingerprint !== pinned)
      throw new Error("Unexpected signing certificate");
    if (prior) assertUpgrade(prior, { version, cert: fingerprint });
    if (inspect(signed) !== version)
      throw new Error("Version changed during signing");
    run(join(tools, "zipalign"), ["-c", "4", signed]);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(signed) as AsyncIterable<Buffer>)
      hash.update(chunk);
    const digest = hash.digest("hex");
    if (!rehearsal) {
      const directory = ".cache/releases";
      mkdirSync(directory, { recursive: true });
      const path = join(
        directory,
        `CorrePlatano-${config.version}-${version}-${digest.slice(0, 12)}.apk`,
      );
      copyFileSync(signed, path, constants.COPYFILE_EXCL);
      console.log(path);
    }
    console.log(
      JSON.stringify({
        rehearsal,
        version,
        certificateSha256: fingerprint,
        apkSha256: digest,
      }),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
if (import.meta.main) await release();
