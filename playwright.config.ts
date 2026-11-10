import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a production build (`npm run test:e2e` builds first).
 * The app runs on port 3200 with its own database, which global-setup resets and
 * seeds. Razorpay keys are fake: tests complete purchases by sending correctly
 * signed webhooks to the running server, as Razorpay would.
 */

const PORT = 3200;
export const E2E = {
  baseURL: `http://localhost:${PORT}`,
  databaseUrl: process.env.E2E_DATABASE_URL ?? "postgresql://kaai:kaai_local_dev@localhost:5433/kaai_e2e?schema=public",
  webhookSecret: "e2e_webhook_secret_not_real",
  keySecret: "e2e_key_secret_not_real",
};

// Test files talk to the same database as the server.
process.env.DATABASE_URL = E2E.databaseUrl;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: E2E.baseURL,
    // The Chrome already installed on the machine (GitHub's Ubuntu runners include it).
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chrome" }, testIgnore: /mobile\.spec\.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"], channel: "chrome" }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    // robots.txt needs no database: Playwright starts the server before global-setup creates it.
    url: `${E2E.baseURL}/robots.txt`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: E2E.databaseUrl,
      APP_URL: E2E.baseURL,
      BETTER_AUTH_URL: E2E.baseURL,
      BETTER_AUTH_SECRET: "e2e-only-secret-0123456789abcdef0123456789",
      EMAIL_DELIVERY: "manual",
      RESEND_API_KEY: "",
      RAZORPAY_KEY_ID: "rzp_test_e2e_not_real",
      RAZORPAY_KEY_SECRET: E2E.keySecret,
      RAZORPAY_WEBHOOK_SECRET: E2E.webhookSecret,
      CRON_SECRET: "e2e-cron-secret-0123456789",
      TAX_MODE: "none",
    },
  },
});
