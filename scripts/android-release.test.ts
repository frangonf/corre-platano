import test from "node:test";
import assert from "node:assert/strict";
import {
  inspectRelease,
  assertUpgrade,
  signerFingerprint,
  releaseEnvironment,
} from "./android-release.ts";

const badging =
  "package: name='com.example.test' versionCode='42' versionName='1'\nnative-code: 'arm64-v8a'";
const xml =
  ["allowBackup", "fullBackupContent", "usesCleartextTraffic"]
    .map((key) => "android:" + key + "(0x1)=(type 0x12)0x0")
    .join("\n") + "\nandroid:dataExtractionRules(0x2)=@xml";
const files =
  "assets/maps/galicia-s6.pmtiles\nassets/maps/galicia-mdt25-terrain.pmtiles";
await test("release policy checks the packaged manifest, ABI, assets and private files", () => {
  const check = (manifest = xml, list = files, badge = badging) =>
    inspectRelease(badge, manifest, list, "com.example.test");
  assert.equal(check(), 42);
  assert.throws(() => check(xml.replace("0x0", "0xffffffff")));
  assert.throws(() => check(xml + "\nandroid:debuggable(0x3)"));
  assert.throws(() => check(xml, ""));
  assert.throws(() =>
    check(xml, files, badging.replace("arm64-v8a", "x86_64")),
  );
  for (const item of [
    "private.FIT",
    "assets/.env",
    "assets/library.sqlite3",
    "assets/fixtures/route.json",
    "test.jks",
  ])
    assert.throws(() => check(xml, files + "\n" + item));
});
await test("updates require one signer, the same certificate and increasing version", () => {
  const line = "Signer #1 certificate SHA-256 digest: " + "a".repeat(64);
  const cert = signerFingerprint(line);
  assert.throws(() => signerFingerprint(""));
  assert.throws(() => signerFingerprint(line + "\n" + line));
  const old = { version: 5, cert };
  assert.throws(() => assertUpgrade(old, old));
  assert.throws(() => assertUpgrade(old, { version: 6, cert: "b" }));
  assertUpgrade(old, { version: 6, cert });
});
await test("build subprocesses receive no signing inputs or developer keys", () => {
  const clean = releaseEnvironment({
    CORRE_PLATANO_RELEASE_KEYSTORE: "private",
    CORRE_PLATANO_DEV_OPENCODE_API_KEY: "private",
    OPENCODE_API_KEY: "private",
    VITE_ENABLE_PROBES: "1",
  });
  assert.equal(clean.VITE_ENABLE_PROBES, "0");
  assert.ok(!Object.values(clean).includes("private"));
});
