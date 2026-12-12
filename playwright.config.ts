import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";
export default defineConfig({
  testDir: "./browser",
  outputDir: "reports/browser",
  snapshotPathTemplate: "{testDir}/snapshots/{arg}{ext}",
  forbidOnly: true,
  updateSnapshots: "none",
  workers: 2,
  use: {
    baseURL,
    browserName: "chromium",
    // Keep text grayscale on hosts configured for LCD subpixel rendering.
    launchOptions: {
      args: ["--font-render-hinting=none", "--disable-lcd-text"],
    },
    timezoneId: "Europe/Madrid",
    locale: "en-GB",
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
  },
  expect: {
    toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.001 },
  },
  webServer: {
    command: "pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort",
    url: baseURL,
  },
});
