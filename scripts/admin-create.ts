/**
 * Promote an existing, verified user to administrator.
 *
 *   npm run admin:create -- --email someone@example.com [--role SUPER_ADMIN]
 *
 * There is deliberately no web route that grants admin rights. The user must register
 * and verify their email first (Phase 4). Every promotion is written to the audit log.
 * Outside production, --allow-unverified skips the verification check for local testing.
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { db } from "../lib/db";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    role: { type: "string", default: "ADMIN" },
    "allow-unverified": { type: "boolean", default: false },
  },
});

async function main() {
  const email = values.email?.trim().toLowerCase();
  if (!email) throw new Error("Usage: npm run admin:create -- --email <address> [--role ADMIN|SUPER_ADMIN]");

  const role = values.role;
  if (role !== "ADMIN" && role !== "SUPER_ADMIN") throw new Error("--role must be ADMIN or SUPER_ADMIN");

  const allowUnverified = values["allow-unverified"];
  if (allowUnverified && process.env.NODE_ENV === "production") {
    throw new Error("--allow-unverified cannot be used in production.");
  }

  const user = await db.user.findUnique({ where: { email } });
  if (!user) throw new Error(`No user with email ${email}. Ask them to register first.`);
  if (user.deletedAt) throw new Error("That account has been deleted.");
  if (!user.emailVerified && !allowUnverified) {
    throw new Error("That user has not verified their email yet.");
  }
  if (user.role === role) {
    console.log(`${email} is already ${role}; nothing to do.`);
    return;
  }

  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { role } }),
    db.auditLog.create({
      data: {
        actorId: null,
        action: "user.role.promote",
        entityType: "User",
        entityId: user.id,
        before: { role: user.role },
        after: { role, via: "cli:admin-create" },
      },
    }),
  ]);

  console.log(`Promoted ${email} from ${user.role} to ${role}.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
