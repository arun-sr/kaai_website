import { db } from "@/lib/db";

export interface RateLimitRule {
  /** Maximum hits allowed in one window. */
  limit: number;
  windowSec: number;
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  retryAfterSec: number;
}

/**
 * Fixed-window counter stored in Postgres, so limits survive restarts and are shared
 * by every app process. One atomic upsert per hit: no read-then-write race.
 */
export async function hitRateLimit(key: string, rule: RateLimitRule, now = new Date()): Promise<RateLimitResult> {
  const cutoff = new Date(now.getTime() - rule.windowSec * 1000);
  const [row] = await db.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowStart")
    VALUES (${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowStart" <= ${cutoff} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimitBucket"."windowStart" <= ${cutoff} THEN ${now} ELSE "RateLimitBucket"."windowStart" END
    RETURNING "count", "windowStart"`;
  const count = Number(row!.count);
  const resetAt = row!.windowStart.getTime() + rule.windowSec * 1000;
  return {
    allowed: count <= rule.limit,
    count,
    retryAfterSec: Math.max(0, Math.ceil((resetAt - now.getTime()) / 1000)),
  };
}

/** Check several keys (e.g. per-IP and per-email); blocked if any is over its limit. */
export async function hitRateLimits(
  checks: { key: string; rule: RateLimitRule }[],
  now = new Date(),
): Promise<RateLimitResult> {
  const results = await Promise.all(checks.map((c) => hitRateLimit(c.key, c.rule, now)));
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length === 0) return { allowed: true, count: Math.max(...results.map((r) => r.count)), retryAfterSec: 0 };
  return { allowed: false, count: Math.max(...blocked.map((r) => r.count)), retryAfterSec: Math.max(...blocked.map((r) => r.retryAfterSec)) };
}

/** Delete expired buckets; run occasionally from cron. */
export async function pruneRateLimits(olderThanSec = 24 * 3600, now = new Date()) {
  return db.rateLimitBucket.deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - olderThanSec * 1000) } } });
}

export const AUTH_LIMITS = {
  signInPerIp: { limit: 20, windowSec: 15 * 60 },
  /** Guessing one account's password from one place. */
  signInPerEmailAndIp: { limit: 5, windowSec: 15 * 60 },
  /**
   * Guessing one account's password from many places. Kept well above the per-IP limit so a
   * stranger can't lock the real owner out with a handful of wrong passwords.
   */
  signInPerEmail: { limit: 30, windowSec: 15 * 60 },
  signUpPerIp: { limit: 5, windowSec: 60 * 60 },
  recoveryPerIp: { limit: 10, windowSec: 60 * 60 },
  recoveryPerEmail: { limit: 3, windowSec: 60 * 60 },
  resetPerIp: { limit: 10, windowSec: 60 * 60 },
  passwordChangePerUser: { limit: 5, windowSec: 60 * 60 },
} as const satisfies Record<string, RateLimitRule>;
