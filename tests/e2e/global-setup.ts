import { execSync } from "node:child_process";
import { Client } from "pg";
import { E2E } from "../../playwright.config";

/**
 * Prepare the dedicated end-to-end database: apply migrations (non-destructive),
 * empty every table, then seed the demo courses. Refuses to touch any database
 * whose name doesn't end in "_e2e", so it can never wipe development or production data.
 */
export default async function globalSetup() {
  const dbName = new URL(E2E.databaseUrl).pathname.slice(1);
  if (!dbName.endsWith("_e2e")) throw new Error(`Refusing to reset "${dbName}": the end-to-end database name must end in _e2e`);

  const env = { ...process.env, DATABASE_URL: E2E.databaseUrl, NODE_ENV: "development" } as NodeJS.ProcessEnv;
  execSync("npx prisma migrate deploy", { stdio: "inherit", env });

  const client = new Client({ connectionString: E2E.databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    );
    if (rows.length) await client.query(`TRUNCATE ${rows.map((r) => `"public"."${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  } finally {
    await client.end();
  }

  execSync("npx tsx prisma/seed.ts", { stdio: "inherit", env });
}
