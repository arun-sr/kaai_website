import { execSync } from "node:child_process";
import "dotenv/config";

/**
 * Vitest global setup for integration tests: apply migrations to a dedicated test
 * database. Fails loudly instead of skipping, so a missing database never shows up
 * as "tests passed".
 */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set. Integration tests need their own Postgres database.");
  }
  if (url === process.env.DATABASE_URL) {
    throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL — tests truncate every table.");
  }
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
