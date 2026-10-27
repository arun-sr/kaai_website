import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { authErrorCode } from "@/lib/auth/errors";
import { authorizeApi, userFromHeaders } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { POLICY_VERSION } from "@/lib/policies";
import { truncateAll } from "./helpers";

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "another long passphrase";

beforeEach(truncateAll);
afterAll(() => db.$disconnect());

/** The most recent queued email of a template for an address. */
async function lastEmail(template: string, to: string) {
  return db.emailOutbox.findFirst({ where: { template, toEmail: to }, orderBy: { createdAt: "desc" } });
}

function urlFrom(row: { payload: unknown } | null): URL {
  const url = (row?.payload as { url?: string } | undefined)?.url;
  if (!url) throw new Error("no url in email payload");
  return new URL(url);
}

async function signUp(email: string, extra: Record<string, unknown> = {}) {
  return auth.api.signUpEmail({ body: { name: "Asha", email, password: PASSWORD, callbackURL: "/verified", termsVersion: POLICY_VERSION, ...extra } as never });
}

async function verify(email: string) {
  const token = urlFrom(await lastEmail("verify_email", email.toLowerCase())).searchParams.get("token")!;
  await auth.api.verifyEmail({ query: { token } });
}

/** Sign in and return request headers carrying the session cookie. */
async function signIn(email: string, password = PASSWORD): Promise<Headers> {
  const res = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  if (!res.ok) throw Object.assign(new Error(`sign-in failed ${res.status}`), { body: await res.json() });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

async function signInError(email: string, password = PASSWORD): Promise<string | null> {
  try {
    await auth.api.signInEmail({ body: { email, password } });
    return null;
  } catch (err) {
    return authErrorCode(err);
  }
}

async function verifiedStudent(email = "asha@example.com") {
  await signUp(email);
  await verify(email);
  return signIn(email);
}

describe("registration", () => {
  it("creates an unverified STUDENT with a lower-cased email and queues a verification email", async () => {
    await signUp("Asha@Example.COM");
    const user = await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } });
    expect(user.emailVerified).toBe(false);
    expect(user.role).toBe("STUDENT");
    const email = await lastEmail("verify_email", "asha@example.com");
    expect(email?.status).toBe("PENDING");
    expect(urlFrom(email).pathname).toBe("/api/auth/verify-email");
  });

  it("ignores a role sent in the sign-up body", async () => {
    await signUp("sneaky@example.com", { role: "ADMIN" }).catch(() => undefined);
    const user = await db.user.findUnique({ where: { email: "sneaky@example.com" } });
    // Either rejected outright or created as a student — never an admin.
    expect(user === null || user.role === "STUDENT").toBe(true);
  });

  it("stores a password hash, never the password", async () => {
    await signUp("asha@example.com");
    const account = await db.account.findFirstOrThrow({ where: { user: { email: "asha@example.com" } } });
    expect(account.password).toBeTruthy();
    expect(account.password).not.toContain(PASSWORD);
  });

  it("a duplicate sign-up doesn't reveal the account, doesn't create a user, and notifies the owner", async () => {
    await signUp("asha@example.com");
    const second = await signUp("ASHA@example.com");
    expect(second.user.email).toBe("asha@example.com");
    expect(await db.user.count()).toBe(1);
    expect(await lastEmail("existing_account_signup", "asha@example.com")).not.toBeNull();
  });
});

describe("email verification", () => {
  it("blocks sign-in until verified, and resends the link on a sign-in attempt", async () => {
    await signUp("asha@example.com");
    expect(await signInError("asha@example.com")).toBe("EMAIL_NOT_VERIFIED");
    expect(await db.emailOutbox.count({ where: { template: "verify_email" } })).toBe(2);
  });

  it("verifying the link allows sign-in", async () => {
    const headers = await verifiedStudent();
    const user = await userFromHeaders(headers);
    expect(user).toMatchObject({ email: "asha@example.com", role: "STUDENT", emailVerified: true });
  });

  it("rejects a tampered verification token", async () => {
    await signUp("asha@example.com");
    const err = await auth.api.verifyEmail({ query: { token: "not-a-real-token" } }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((await db.user.findUniqueOrThrow({ where: { email: "asha@example.com" } })).emailVerified).toBe(false);
  });
});

describe("sign-in", () => {
  it("rejects a wrong password with a generic error", async () => {
    await signUp("asha@example.com");
    await verify("asha@example.com");
    expect(await signInError("asha@example.com", "wrong password here")).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("gives the same error for an unknown email as for a wrong password", async () => {
    expect(await signInError("nobody@example.com")).toBe("INVALID_EMAIL_OR_PASSWORD");
  });

  it("signing out ends the session", async () => {
    const headers = await verifiedStudent();
    await auth.api.signOut({ headers });
    expect(await userFromHeaders(headers)).toBeNull();
  });
});

describe("password reset", () => {
  it("resets the password, revokes existing sessions and sends a security notice", async () => {
    const oldSession = await verifiedStudent();
    await auth.api.requestPasswordReset({ body: { email: "asha@example.com", redirectTo: "/reset-password" } });
    const link = urlFrom(await lastEmail("reset_password", "asha@example.com"));
    const token = link.pathname.split("/").at(-1)!;

    await auth.api.resetPassword({ body: { token, newPassword: NEW_PASSWORD } });

    expect(await userFromHeaders(oldSession)).toBeNull();
    expect(await signInError("asha@example.com", PASSWORD)).toBe("INVALID_EMAIL_OR_PASSWORD");
    expect(await userFromHeaders(await signIn("asha@example.com", NEW_PASSWORD))).not.toBeNull();
    expect(await lastEmail("password_changed", "asha@example.com")).not.toBeNull();
  });

  it("a reset token works only once", async () => {
    await verifiedStudent();
    await auth.api.requestPasswordReset({ body: { email: "asha@example.com", redirectTo: "/reset-password" } });
    const token = urlFrom(await lastEmail("reset_password", "asha@example.com")).pathname.split("/").at(-1)!;
    await auth.api.resetPassword({ body: { token, newPassword: NEW_PASSWORD } });
    const again = await auth.api.resetPassword({ body: { token, newPassword: "a third passphrase" } }).catch((e) => e);
    expect(authErrorCode(again)).toBe("INVALID_TOKEN");
  });

  it("an unknown email gets no email and no error", async () => {
    await expect(
      auth.api.requestPasswordReset({ body: { email: "nobody@example.com", redirectTo: "/reset-password" } }),
    ).resolves.toBeTruthy();
    expect(await db.emailOutbox.count()).toBe(0);
  });
});

describe("authorization boundaries", () => {
  it("no cookie or a forged cookie resolves to no user", async () => {
    expect(await userFromHeaders(new Headers())).toBeNull();
    expect(await userFromHeaders(new Headers({ cookie: "better-auth.session_token=forged.value" }))).toBeNull();
  });

  it("roles are read from the database on every request", async () => {
    const headers = await verifiedStudent();
    expect((await userFromHeaders(headers))?.role).toBe("STUDENT");
    await db.user.update({ where: { email: "asha@example.com" }, data: { role: "ADMIN" } });
    expect((await userFromHeaders(headers))?.role).toBe("ADMIN");
    await db.user.update({ where: { email: "asha@example.com" }, data: { role: "STUDENT" } });
    expect((await userFromHeaders(headers))?.role).toBe("STUDENT");
  });

  it("API guard: 401 for visitors, 403 for students on admin endpoints, OK for admins", async () => {
    const anon = await authorizeApi(new Request("http://localhost/api/x"), { admin: true });
    expect(anon.response?.status).toBe(401);

    const headers = await verifiedStudent();
    const req = new Request("http://localhost/api/x", { headers });
    expect((await authorizeApi(req)).user?.email).toBe("asha@example.com");
    expect((await authorizeApi(req, { admin: true })).response?.status).toBe(403);

    await db.user.update({ where: { email: "asha@example.com" }, data: { role: "ADMIN" } });
    expect((await authorizeApi(req, { admin: true })).user?.role).toBe("ADMIN");
  });

  it("a deleted account loses its session and can't sign in again", async () => {
    const headers = await verifiedStudent();
    await db.user.update({ where: { email: "asha@example.com" }, data: { deletedAt: new Date() } });
    expect(await userFromHeaders(headers)).toBeNull();
    await expect(signIn("asha@example.com")).rejects.toThrow();
  });

  it("one student's session never resolves to another student", async () => {
    const a = await verifiedStudent("a@example.com");
    const b = await verifiedStudent("b@example.com");
    expect((await userFromHeaders(a))?.email).toBe("a@example.com");
    expect((await userFromHeaders(b))?.email).toBe("b@example.com");
  });
});
