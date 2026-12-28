import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const esCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  forbidOnly: esCi,
  retries: esCi ? 1 : 0,
  workers: 1,
  timeout: 45_000,
  expect: {
    timeout: 8_000,
  },
  reporter: esCi ? [["list"], ["github"]] : [["list"]],
  outputDir: esCi
    ? "test-results"
    : path.join(os.tmpdir(), "mostrador-playwright-results"),
  use: {
    baseURL: "http://127.0.0.1:4173",
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: esCi ? "on-first-retry" : "off",
    screenshot: "off",
    video: "off",
    locale: "es-AR",
    timezoneId: "America/Argentina/Buenos_Aires",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
