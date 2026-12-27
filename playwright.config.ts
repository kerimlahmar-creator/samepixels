import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:4181", viewport: { width: 800, height: 600 } },
  webServer: { command: "node tests/serve.mjs", url: "http://localhost:4181/pages/system.html", reuseExistingServer: !process.env["CI"] },
});
