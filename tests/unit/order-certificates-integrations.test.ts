import { describe, expect, it } from "vitest";
import { checkIntegration, integrationStatus } from "@/lib/admin/integrations";
import { canAccessLesson } from "@/lib/enrollment/access";
import { renderEmail } from "@/lib/email/templates";
import { formatCertificateSerial } from "@/lib/learning/certificates";
import { lockedLessons, nextRequiredLesson } from "@/lib/learning/sequence";
import { certificateText, DEFAULT_CERTIFICATE, NO_CERTIFICATE } from "@/lib/course-terms";

const L = (id: string, isPreview = false) => ({ id, isPreview });

describe("lessons in order", () => {
  const lessons = [L("a"), L("b"), L("p", true), L("c")];

  it("opens everything up to the first unfinished lesson; previews stay open", () => {
    expect([...lockedLessons(lessons, new Set(), true)]).toEqual(["b", "c"]);
    expect([...lockedLessons(lessons, new Set(["a"]), true)]).toEqual(["c"]);
    // A preview is open to everyone but is still a step: an unfinished one holds back what follows.
    expect([...lockedLessons(lessons, new Set(["a", "b"]), true)]).toEqual(["c"]);
    expect([...lockedLessons(lessons, new Set(["a", "b", "p"]), true)]).toEqual([]);
    expect([...lockedLessons(lessons, new Set(), false)]).toEqual([]);
    expect(nextRequiredLesson(lessons, new Set(["a"]))).toBe("b");
    expect(nextRequiredLesson(lessons, new Set(["a", "b", "p", "c"]))).toBeNull();
  });

  it("a locked lesson is refused to its owner but never to admins", () => {
    const base = { course: { status: "PUBLISHED" as const }, lesson: { status: "PUBLISHED" as const, isPreview: false }, enrollment: { status: "ACTIVE" as const } };
    expect(canAccessLesson({ ...base, lockedInOrder: true })).toEqual({ allowed: false, reason: "locked" });
    expect(canAccessLesson({ ...base, lockedInOrder: true, isAdmin: true }).allowed).toBe(true);
    expect(canAccessLesson(base)).toEqual({ allowed: true, reason: "owner" });
  });
});

describe("certificates", () => {
  it("numbers and wording", () => {
    expect(formatCertificateSerial(2026, 42)).toBe("KAAI-C-2026-000042");
    expect(() => formatCertificateSerial(2026, 0)).toThrow(RangeError);
    expect(certificateText({ offersCertificate: true, certificateInfo: null })).toBe(DEFAULT_CERTIFICATE);
    expect(certificateText({ offersCertificate: true, certificateInfo: "Custom" })).toBe("Custom");
    expect(certificateText({ offersCertificate: false, certificateInfo: "Custom" })).toBe(NO_CERTIFICATE);
  });

  it("email escapes the course title and links to the certificate", () => {
    const e = renderEmail("certificate_issued", { name: "Asha", courseTitle: "<b>ML</b>", url: "https://www.keralaaiacademy.com/certificates/abc" });
    expect(e.subject).toContain("<b>ML</b>");
    expect(e.html).toContain("&lt;b&gt;ML&lt;/b&gt;");
    expect(e.html).toContain("/certificates/abc");
  });
});

describe("integrations page", () => {
  const byId = (env: Record<string, string>) => Object.fromEntries(integrationStatus(env).map((i) => [i.id, i]));

  it("reports what's missing without showing secret values", () => {
    const s = byId({});
    expect(s.razorpay).toMatchObject({ state: "missing", missing: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] });
    expect(s.email!.state).toBe("missing");
    expect(s.tax!.notes[0]).toMatch(/No GST/);

    const full = byId({ RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s3cret-value", RAZORPAY_WEBHOOK_SECRET: "whsec-value", RESEND_API_KEY: "re_key", EMAIL_FROM: "KAAI <a@b.c>" });
    expect(full.razorpay!.state).toBe("ready");
    expect(full.email!.state).toBe("ready");
    expect(JSON.stringify(integrationStatus({ RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s3cret-value" }))).not.toContain("s3cret-value");
  });

  it("live keys stay off until PAYMENTS_LIVE_ENABLED", () => {
    expect(byId({ RAZORPAY_KEY_ID: "rzp_live_x", RAZORPAY_KEY_SECRET: "y", RAZORPAY_WEBHOOK_SECRET: "z" }).razorpay!.state).toBe("missing");
    expect(byId({ RAZORPAY_KEY_ID: "rzp_live_x", RAZORPAY_KEY_SECRET: "y", RAZORPAY_WEBHOOK_SECRET: "z", PAYMENTS_LIVE_ENABLED: "true" }).razorpay!.state).toBe("ready");
  });

  it("connection checks turn provider answers into plain messages", async () => {
    const answer = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const rzp = { RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "x" };
    expect(await checkIntegration("razorpay", { env: rzp, fetch: answer(200) })).toMatchObject({ ok: true, message: expect.stringMatching(/test keys/) });
    expect(await checkIntegration("razorpay", { env: rzp, fetch: answer(401) })).toMatchObject({ ok: false, message: expect.stringMatching(/rejected/) });
    expect(await checkIntegration("razorpay", { env: {} })).toMatchObject({ ok: false });

    const stream = { BUNNY_STREAM_LIBRARY_ID: "759", BUNNY_STREAM_API_KEY: "k" };
    expect(await checkIntegration("bunny_stream", { env: stream, fetch: answer(200, { totalItems: 3 }) })).toMatchObject({ ok: true, message: expect.stringMatching(/3 videos/) });
    expect(await checkIntegration("bunny_stream", { env: stream, fetch: answer(404) })).toMatchObject({ ok: false, message: expect.stringMatching(/library id/) });

    const failing = (async () => {
      throw new Error("getaddrinfo ENOTFOUND");
    }) as unknown as typeof fetch;
    expect(await checkIntegration("bunny_storage", { env: { BUNNY_STORAGE_ZONE: "z", BUNNY_STORAGE_API_KEY: "k" }, fetch: failing })).toMatchObject({ ok: false, message: expect.stringMatching(/couldn't be reached/) });

    expect(await checkIntegration("email", { env: { EMAIL_TRANSPORT: "log", NODE_ENV: "development" }, adminEmail: "a@example.com" })).toMatchObject({ ok: true });
  });
});
