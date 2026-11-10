import { describe, expect, it } from "vitest";
import { webhookPatterns } from "@/lib/account/delete";

/** Mimics Postgres ILIKE with ESCAPE '!', to check the patterns match what we intend. */
const escapeRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function ilike(text: string, pattern: string): boolean {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === "!") re += escapeRe(pattern[++i]!);
    else if (c === "%") re += "[\\s\\S]*";
    else if (c === "_") re += "[\\s\\S]";
    else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`, "i").test(text);
}

const payload = (email: string, contact: string) => JSON.stringify({ payload: { payment: { entity: { email, contact } } } });

describe("webhookPatterns", () => {
  it("matches the person's own email and phone", () => {
    const [email, phone] = webhookPatterns("Asha@Example.com", "+91 98765-43210");
    expect(ilike(payload("asha@example.com", "+911111111111"), email!)).toBe(true);
    expect(ilike(payload("x@y.com", "+919876543210"), phone!)).toBe(true);
  });

  it("treats _ and % in an email literally", () => {
    const [email] = webhookPatterns("a_b@x.com", null);
    expect(ilike(payload("axb@x.com", ""), email!)).toBe(false);
    expect(ilike(payload("a_b@x.com", ""), email!)).toBe(true);
  });

  it("does not match a longer address that contains the email", () => {
    const [email] = webhookPatterns("b@x.com", null);
    expect(ilike(payload("ab@x.com", ""), email!)).toBe(false);
  });

  it("skips phone numbers too short to match safely", () => {
    expect(webhookPatterns("a@x.com", "12345")).toHaveLength(1);
  });
});
