import { defineConfig } from "@playwright/test";

// One worker: every spec shares one fork, and the parity check needs the head to stay put between the page's quote and the CLI's.
// The installed Google Chrome (channel "chrome"), so nothing is downloaded to run the suite.
export default defineConfig({
  testDir: "e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  timeout: 240_000,
  expect: { timeout: 60_000 },
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  reporter: [["list"]],
  use: { channel: "chrome", headless: true, viewport: { width: 1100, height: 900 }, screenshot: "only-on-failure" },
});
