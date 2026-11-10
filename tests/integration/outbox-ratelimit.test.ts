import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { deliverEmail, enqueueEmail, MAX_ATTEMPTS, processOutbox } from "@/lib/email/outbox";
import type { EmailTransport } from "@/lib/email/transport";
import { hitRateLimit, hitRateLimits, pruneRateLimits } from "@/lib/rate-limit";
import { truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(() => db.$disconnect());

function fakeTransport(fail = false) {
  const send = vi.fn(async () => {
    if (fail) throw new Error("provider down");
    return { providerId: "msg_1" };
  });
  return { transport: { name: "fake", send } satisfies EmailTransport, send };
}

const verifyEmail = { template: "verify_email" as const, to: "Asha@Example.com", payload: { name: "Asha", url: "https://x/verify?token=SECRET" } };

describe("email outbox", () => {
  it("sends a queued email and scrubs the one-time link afterwards", async () => {
    const row = (await enqueueEmail(verifyEmail))!;
    const { transport, send } = fakeTransport();
    expect(await deliverEmail(row.id, transport)).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    const sent = send.mock.calls[0] as unknown as [{ to: string; text: string }];
    expect(sent[0].to).toBe("asha@example.com");
    expect(sent[0].text).toContain("token=SECRET");
    const after = await db.emailOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.status).toBe("SENT");
    expect(JSON.stringify(after.payload)).not.toContain("SECRET");
  });

  it("retries with backoff when the provider fails, then gives up", async () => {
    const row = (await enqueueEmail(verifyEmail))!;
    const { transport } = fakeTransport(true);
    // Start just after the row was queued (it is due from its creation time).
    let now = new Date(Date.now() + 1000);
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      expect(await deliverEmail(row.id, transport, now)).toBe("retry");
      const r = await db.emailOutbox.findUniqueOrThrow({ where: { id: row.id } });
      expect(r.status).toBe("PENDING");
      expect(r.attempts).toBe(i);
      expect(r.lastError).toContain("provider down");
      // Not due again until the backoff has passed.
      expect(await deliverEmail(row.id, transport, now)).toBe("skipped");
      now = new Date(r.nextAttemptAt.getTime() + 1);
    }
    expect(await deliverEmail(row.id, transport, now)).toBe("failed");
    const final = await db.emailOutbox.findUniqueOrThrow({ where: { id: row.id } });
    expect(final.status).toBe("FAILED");
    expect(JSON.stringify(final.payload)).not.toContain("SECRET");
  });

  it("never sends the same email twice when two workers race", async () => {
    const row = (await enqueueEmail(verifyEmail))!;
    const { transport, send } = fakeTransport();
    const results = await Promise.all([deliverEmail(row.id, transport), deliverEmail(row.id, transport), deliverEmail(row.id, transport)]);
    expect(results.filter((r) => r === "sent")).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
  });

  it("dedupe keys stop the same email being queued twice", async () => {
    expect(await enqueueEmail({ ...verifyEmail, dedupeKey: "receipt:order_1" })).not.toBeNull();
    expect(await enqueueEmail({ ...verifyEmail, dedupeKey: "receipt:order_1" })).toBeNull();
    expect(await db.emailOutbox.count()).toBe(1);
  });

  it("concurrent enqueues with one dedupe key insert once and never throw", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => db.$transaction((tx) => enqueueEmail({ ...verifyEmail, dedupeKey: "dispute:dp_1" }, tx))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await db.emailOutbox.count()).toBe(1);
  });

  it("sends each row with a stable idempotency key", async () => {
    const row = (await enqueueEmail(verifyEmail))!;
    const { transport, send } = fakeTransport();
    await deliverEmail(row.id, transport);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: `outbox-${row.id}` }));
  });

  it("the cron processor delivers everything that is due", async () => {
    await enqueueEmail(verifyEmail);
    await enqueueEmail({ template: "password_changed", to: "b@example.com", payload: { name: "B" } });
    const { transport, send } = fakeTransport();
    expect(await processOutbox(10, transport)).toEqual({ sent: 2, retry: 0, failed: 0, skipped: 0 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await processOutbox(10, transport)).toEqual({ sent: 0, retry: 0, failed: 0, skipped: 0 });
  });
});

describe("rate limiter", () => {
  const rule = { limit: 3, windowSec: 60 };
  const t0 = new Date("2026-10-25T10:00:00Z");

  it("allows up to the limit, then blocks with a retry time", async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push(await hitRateLimit("k", rule, t0));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
    expect(results[3]!.retryAfterSec).toBe(60);
  });

  it("starts a fresh window once the old one has passed", async () => {
    for (let i = 0; i < 4; i++) await hitRateLimit("k", rule, t0);
    const later = await hitRateLimit("k", rule, new Date(t0.getTime() + 61_000));
    expect(later).toMatchObject({ allowed: true, count: 1 });
  });

  it("counts concurrent hits exactly", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => hitRateLimit("burst", { limit: 5, windowSec: 60 }, t0)));
    expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  it("blocks when any of several keys is over its limit", async () => {
    for (let i = 0; i < 3; i++) await hitRateLimit("email:a", rule, t0);
    const r = await hitRateLimits([{ key: "ip:1", rule }, { key: "email:a", rule }], t0);
    expect(r.allowed).toBe(false);
  });

  it("keys are independent", async () => {
    for (let i = 0; i < 3; i++) await hitRateLimit("a", rule, t0);
    expect((await hitRateLimit("b", rule, t0)).allowed).toBe(true);
  });

  it("prunes old buckets", async () => {
    await hitRateLimit("old", rule, new Date(t0.getTime() - 2 * 86_400_000));
    await hitRateLimit("new", rule, t0);
    await pruneRateLimits(86_400, t0);
    expect((await db.rateLimitBucket.findMany()).map((b) => b.key)).toEqual(["new"]);
  });
});
