import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";

export const GALICIA_MAP_RELEASE =
  "https://github.com/frangonf/corre-platano/releases/download/maps-galicia-v1";

export type GaliciaPackKind = "vector" | "terrain";

export type GaliciaPack = {
  name: string;
  bytes: number;
  sha256: string;
  source?: string;
};

export const GALICIA_PACKS: Record<GaliciaPackKind, GaliciaPack> = {
  vector: {
    name: "galicia-s6.pmtiles",
    bytes: 120_246_929,
    sha256: "d46cc193ea281675821237c58b87aea8c223939d7556862cc9e9d10a2c24afb9",
    source: process.env.GALICIA_PMTILES_PATH,
  },
  terrain: {
    name: "galicia-mdt25-terrain.pmtiles",
    bytes: 118_359_490,
    sha256: "170abb2cc7428673f3645698e7876e69160dd3548079dea974e1aff491b67fc6",
    source: process.env.GALICIA_TERRAIN_PMTILES_PATH,
  },
};

export async function matchesGaliciaPin(
  path: string,
  pack: Pick<GaliciaPack, "bytes" | "sha256">,
): Promise<boolean> {
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.size !== pack.bytes) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path))
    hash.update(chunk as Buffer);
  return hash.digest("hex") === pack.sha256;
}

export async function prepareGaliciaPack(
  pack: GaliciaPack,
  options: { directory?: string; release?: string } = {},
): Promise<{ output: string; reused: boolean }> {
  const directory = options.directory ?? ".cache/maps";
  const release = options.release ?? GALICIA_MAP_RELEASE;
  const output = join(directory, pack.name);

  if (await matchesGaliciaPin(output, pack)) {
    return { output, reused: true };
  }

  await mkdir(directory, { recursive: true });
  const staging = await mkdtemp(join(directory, ".preparing-"));
  try {
    const candidate = join(staging, pack.name);
    if (pack.source) {
      await copyFile(pack.source, candidate);
    } else {
      const url = `${release}/${pack.name}`;
      const download = spawnSync(
        "curl",
        [
          "-q",
          "--fail",
          "--silent",
          "--show-error",
          "--location",
          "--proto",
          "=https",
          "--proto-redir",
          "=https",
          "--connect-timeout",
          "15",
          "--max-time",
          "300",
          "--retry",
          "2",
          "--max-filesize",
          String(pack.bytes),
          "--output",
          candidate,
          url,
        ],
        { stdio: "inherit" },
      );
      if (download.error) throw download.error;
      if (download.status !== 0) throw new Error(`Could not download ${url}`);
    }

    if (!(await matchesGaliciaPin(candidate, pack))) {
      throw new Error(
        `${pack.name} does not match the pinned size and SHA-256`,
      );
    }
    await rename(candidate, output);
    return { output, reused: false };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const kind = process.argv[2];
  if (kind !== "vector" && kind !== "terrain") {
    throw new Error(
      "Usage: node scripts/prepare-galicia-map.ts vector|terrain",
    );
  }
  const { output, reused } = await prepareGaliciaPack(GALICIA_PACKS[kind]);
  console.log(`${reused ? "Already prepared" : "Prepared"} ${output}`);
}
