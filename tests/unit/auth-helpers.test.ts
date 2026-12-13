import { describe, expect, it } from "vitest";
import { isAuthorizedCron } from "@/lib/cron";
import { authErrorMessage, callbackErrorMessage, GENERIC_ERROR, rateLimitedMessage } from "@/lib/auth/errors";
import { loginHref, safeNext } from "@/lib/auth/redirect";
import { changePasswordSchema, fieldErrors, profileSchema, signUpSchema } from "@/lib/auth/schemas";
import { escapeHtml, renderEmail } from "@/lib/email/templates";
import { transportFromEnv } from "@/lib/email/transport";
import { clientIp } from "@/lib/http";

describe("safeNext", () => {
  it("allows same-site paths with query and hash", () => {
    expect(safeNext("/courses/python?x=1#top")).toBe("/courses/python?x=1#top");
  });

  it.each([
    ["//evil.com"],
    ["/\\evil.com"],
    ["/.//evil.com"],
    ["/x/..//evil.com"],
    ["/%2e//evil.com"],
    ["https://evil.com"],
    ["javascript:alert(1)"],
    ["evil.com"],
    [""],
    ["/a\nb"],
    [undefined],
    [42],
    ["/" + "a".repeat(600)],
  ])("rejects %j", (value) => {
    expect(safeNext(value)).toBe("/dashboard");
  });

  it("never bounces back into auth pages", () => {
    expect(safeNext("/login?next=/x")).toBe("/dashboard");
    expect(safeNext("/reset-password")).toBe("/dashboard");
  });

  it("builds an encoded login link", () => {
    expect(loginHref("/courses/a?b=1")).toBe("/login?next=%2Fcourses%2Fa%3Fb%3D1");
  });
});

describe("clientIp", () => {
  it("prefers X-Real-IP set by our proxy", () => {
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" }))).toBe("203.0.113.7");
  });

  it("uses the last X-Forwarded-For hop, ignoring spoofed earlier ones", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
  });

  it("ignores garbage", () => {
    expect(clientIp(new Headers({ "x-real-ip": "not-an-ip" }))).toBe("unknown");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("auth schemas", () => {
  const ok = { name: "Asha", email: " Asha@Example.com ", password: "long enough pw", confirmPassword: "long enough pw", acceptTerms: "on" };

  it("normalises email and accepts a valid sign-up", () => {
    const r = signUpSchema.safeParse(ok);
    expect(r.success && r.data.email).toBe("asha@example.com");
  });

  it("reports short and mismatched passwords per field", () => {
    const r = signUpSchema.safeParse({ ...ok, password: "short", confirmPassword: "other" });
    expect(r.success).toBe(false);
    const errors = fieldErrors(r.error!);
    expect(errors.password).toMatch(/at least 10/);
  });

  it("reports mismatched confirmation", () => {
    const r = signUpSchema.safeParse({ ...ok, confirmPassword: "different but long" });
    expect(fieldErrors(r.error!).confirmPassword).toBe("Passwords don't match.");
  });

  it("requires accepting the terms", () => {
    const r = signUpSchema.safeParse({ ...ok, acceptTerms: "" });
    expect(fieldErrors(r.error!).acceptTerms).toMatch(/accept the Terms/);
  });

  it("rejects markup in names", () => {
    expect(signUpSchema.safeParse({ ...ok, name: "<script>" }).success).toBe(false);
  });

  it("requires the new password to differ from the current one", () => {
    const r = changePasswordSchema.safeParse({ currentPassword: "same password!", password: "same password!", confirmPassword: "same password!" });
    expect(fieldErrors(r.error!).password).toBe("Choose a different password.");
  });

  it("normalises phone numbers and allows empty", () => {
    expect(profileSchema.parse({ name: "A", phone: "+91 89434 38494" }).phone).toBe("+918943438494");
    expect(profileSchema.parse({ name: "A", phone: "" }).phone).toBeNull();
    expect(profileSchema.safeParse({ name: "A", phone: "call me" }).success).toBe(false);
  });
});

describe("auth error messages", () => {
  it("maps known Better Auth codes", () => {
    expect(authErrorMessage({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } })).toMatch(/don't match/);
    expect(authErrorMessage({ body: { code: "EMAIL_NOT_VERIFIED" } })).toMatch(/verify your email/);
  });

  it("hides unknown errors behind a generic message", () => {
    const original = console.error;
    console.error = () => {};
    try {
      expect(authErrorMessage(new Error("db connection string leaked"))).toBe(GENERIC_ERROR);
    } finally {
      console.error = original;
    }
  });

  it("explains callback errors and rate limits", () => {
    expect(callbackErrorMessage("TOKEN_EXPIRED")).toMatch(/expired/);
    expect(callbackErrorMessage(undefined)).toBeNull();
    expect(rateLimitedMessage(61)).toBe("Too many attempts. Please wait 2 minutes and try again.");
  });
});

describe("email templates", () => {
  it("escapes user-supplied values in HTML", () => {
    const html = renderEmail("verify_email", { name: '<img src=x onerror="alert(1)">', url: "https://x/?a=1&b=2" }).html;
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
    expect(html).toContain("a=1&amp;b=2");
    expect(escapeHtml(`'"`)).toBe("&#39;&quot;");
  });

  it("security notice contains no reset or verification link that could be phished", () => {
    const email = renderEmail("password_changed", { name: "Asha" });
    expect(email.subject).toMatch(/password was changed/);
    expect(email.text).not.toMatch(/reset-password|verify-email|token=/);
    expect(email.html).not.toMatch(/reset-password|verify-email|token=/);
  });
});

describe("email transport selection", () => {
  it("refuses to run production without a provider", () => {
    expect(() => transportFromEnv({ NODE_ENV: "production" })).toThrow(/RESEND_API_KEY/);
  });

  it("uses the console in development and Resend when configured", () => {
    expect(transportFromEnv({ NODE_ENV: "development" }).name).toBe("log");
    // Log-only email is for a localhost rehearsal; a real domain refuses it.
    expect(transportFromEnv({ NODE_ENV: "production", EMAIL_TRANSPORT: "log", APP_URL: "https://localhost" }).name).toBe("log");
    expect(() => transportFromEnv({ NODE_ENV: "production", EMAIL_TRANSPORT: "log", APP_URL: "https://www.keralaaiacademy.com" })).toThrow(/localhost/);
    expect(() => transportFromEnv({ NODE_ENV: "production", EMAIL_TRANSPORT: "log", APP_URL: "https://localhost.evil.com" })).toThrow(/localhost/);
    expect(transportFromEnv({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.c" }).name).toBe("resend");
    expect(() => transportFromEnv({ RESEND_API_KEY: "re_x" })).toThrow(/EMAIL_FROM/);
  });
});

describe("cron authorisation", () => {
  const secret = "0123456789abcdef-secret";
  const req = (auth?: string) => new Request("http://x/api/cron/outbox", { method: "POST", headers: auth ? { authorization: auth } : {} });

  it("needs the exact bearer secret", () => {
    expect(isAuthorizedCron(req(`Bearer ${secret}`), secret)).toBe(true);
    expect(isAuthorizedCron(req(`Bearer ${secret}x`), secret)).toBe(false);
    expect(isAuthorizedCron(req(), secret)).toBe(false);
  });

  it("is closed when no strong secret is configured", () => {
    expect(isAuthorizedCron(req("Bearer "), "")).toBe(false);
    expect(isAuthorizedCron(req("Bearer short"), "short")).toBe(false);
  });
});
