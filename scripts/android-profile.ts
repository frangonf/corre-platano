import { spawnSync } from "node:child_process";

// Only report aggregate counters. Never print raw dumps, process IDs or serials.
export function counters(memory: string, frames: string) {
  const read = (raw: string, re: RegExp) => {
    const value = raw.match(re)?.[1];
    return value === undefined ? null : Number(value);
  };
  return {
    totalPssKiB: read(memory, /TOTAL PSS:\s+(\d+)/),
    totalRssKiB: read(memory, /TOTAL RSS:\s+(\d+)/),
    renderedFrames: read(frames, /Total frames rendered:\s+(\d+)/),
    jankyFrames: read(frames, /Janky frames:\s+(\d+)/),
    p95FrameMs: read(frames, /95th percentile:\s+(\d+)ms/),
    missedVsync: read(frames, /Number Missed Vsync:\s+(\d+)/),
  };
}

if (import.meta.main) {
  const serial = process.env.ANDROID_SERIAL;
  if (!serial)
    throw new Error("Select the running test device with ANDROID_SERIAL.");
  function dump(command: string) {
    const result = spawnSync(
      process.env.ADB_BINARY ?? "adb",
      ["-s", serial!, "shell", "dumpsys", command, "com.frangonf.correplatano"],
      { encoding: "utf8", timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
    );
    if (result.status !== 0)
      throw new Error("Android could not read app counters.");
    return result.stdout;
  }
  const result = counters(dump("meminfo"), dump("gfxinfo"));
  if (result.totalPssKiB === null && result.renderedFrames === null)
    throw new Error(
      "No app counters available. Open CorrePlatano on the selected device.",
    );
  console.log(JSON.stringify(result, null, 2));
}
