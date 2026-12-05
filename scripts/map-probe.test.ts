import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test, { type TestContext } from "node:test";

function restrictedProbe(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "corre-map-probe-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, "lugo probe.pmtiles");
  const bin = join(directory, "bin");
  mkdirSync(bin);
  const allowed = ["mise", "sh", "bash", "dirname", "mkdir", "cp", "rm", "mv"];
  for (const command of allowed) {
    const args = ["-c", 'command -v "$1"', "sh", command];
    const executable = spawnSync("/bin/sh", args, { encoding: "utf8" });
    assert.equal(executable.status, 0, `Could not locate ${command}`);
    symlinkSync(executable.stdout.trim(), join(bin, command));
  }
  // CI already provides Node in its base image rather than installing it through mise.
  symlinkSync(process.execPath, join(bin, "node"));

  function prepare() {
    return spawnSync("mise", ["run", "map:probe:prepare"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: bin,
        LUGO_PMTILES_PATH: output,
        MISE_AUTO_INSTALL: "false",
      },
    });
  }
  return { bin, output, prepare };
}

await test("probe map preparation restores and reuses verified archives without sha256sum", (t) => {
  const { output, prepare } = restrictedProbe(t);
  // A stale cache must not be trusted or require a historical network URL.
  writeFileSync(output, "invalid archive");
  const restored = prepare();
  assert.equal(restored.status, 0, restored.stderr || restored.stdout);
  const bytes = readFileSync(output);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    "edfdf7621c2e4e772dfa94d6119d35c0014d0c985df6a547f280a50bc0f096e5",
  );
  assert.deepEqual(bytes, readFileSync("src-tauri/maps/lugo-s0.pmtiles"));

  // A verified cache is reused without rewriting it.
  const marker = 1_700_000_000;
  utimesSync(output, marker, marker);
  const reused = prepare();
  assert.equal(reused.status, 0, reused.stderr || reused.stdout);
  assert.equal(statSync(output).mtimeMs, marker * 1_000);
});

await test("probe map preparation rejects a corrupt copy before replacing the output", (t) => {
  const { bin, output, prepare } = restrictedProbe(t);
  const cp = join(bin, "cp");
  rmSync(cp);
  writeFileSync(cp, '#!/bin/sh\nprintf "%s" "corrupt copy" > "$2"\n', {
    mode: 0o755,
  });
  writeFileSync(output, "old archive");

  const result = prepare();
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stderr, /SHA-256 verification failed/);
  assert.equal(readFileSync(output, "utf8"), "old archive");
  assert.equal(existsSync(`${output}.tmp`), false);
});
