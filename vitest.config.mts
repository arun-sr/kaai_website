import "dotenv/config";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./", import.meta.url)) };

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        test: { name: "unit", environment: "node", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          globalSetup: ["tests/integration/setup.ts"],
          // Point the app's DB client at the test database.
          env: {
            DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
            // Test-only secret; real secrets live in .env / the host's secret store.
            BETTER_AUTH_SECRET: "test-only-secret-0123456789abcdef0123456789",
            BETTER_AUTH_URL: "http://localhost:3000",
            APP_URL: "http://localhost:3000",
            // Tests deliver queued emails explicitly with a fake transport.
            EMAIL_DELIVERY: "manual",
            RESEND_API_KEY: "",
          },
          // Tests share one database; run files one at a time.
          fileParallelism: false,
        },
      },
    ],
  },
});
