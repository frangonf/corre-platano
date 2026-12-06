import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  GALICIA_MAP_RELEASE,
  GALICIA_PACKS,
  prepareGaliciaPack,
} from "./prepare-galicia-map.ts";

await test("Galicia map release points to the maps-galicia-v1 release in this repository", () => {
  assert.equal(
    GALICIA_MAP_RELEASE,
    "https://github.com/frangonf/corre-platano/releases/download/maps-galicia-v1",
  );
  assert.equal(GALICIA_PACKS.vector.name, "galicia-s6.pmtiles");
  assert.equal(GALICIA_PACKS.terrain.name, "galicia-mdt25-terrain.pmtiles");
});

await test("prepareGaliciaPack verifies local archives, reuses valid outputs, and rejects corrupt files", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "corre-galicia-map-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const validBytes = Buffer.from("synthetic-pmtiles-archive");
  const validSha256 = createHash("sha256").update(validBytes).digest("hex");
  const validSource = join(directory, "source.pmtiles");
  writeFileSync(validSource, validBytes);

  const cacheDir = join(directory, "cache");
  const pack = {
    name: "galicia-test.pmtiles",
    bytes: validBytes.length,
    sha256: validSha256,
    source: validSource,
  };

  const first = await prepareGaliciaPack(pack, { directory: cacheDir });
  assert.equal(first.reused, false);
  assert.deepEqual(readFileSync(first.output), validBytes);

  const markerSeconds = 1_700_000_000;
  utimesSync(first.output, markerSeconds, markerSeconds);
  const second = await prepareGaliciaPack(pack, { directory: cacheDir });
  assert.equal(second.reused, true);
  assert.equal(statSync(first.output).mtimeMs, markerSeconds * 1_000);

  const corruptSameSize = Buffer.alloc(validBytes.length, 0x78);
  const corruptSource = join(directory, "corrupt.pmtiles");
  writeFileSync(corruptSource, corruptSameSize);

  const staleOutput = join(cacheDir, pack.name);
  writeFileSync(staleOutput, "stale archive");

  await assert.rejects(
    () =>
      prepareGaliciaPack(
        { ...pack, source: corruptSource },
        { directory: cacheDir },
      ),
    /does not match the pinned size and SHA-256/,
  );
  assert.equal(readFileSync(staleOutput, "utf8"), "stale archive");
  assert.deepEqual(readdirSync(cacheDir), ["galicia-test.pmtiles"]);
});
