import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email/outbox";
import { POLICY_VERSION } from "@/lib/policies";
import { absoluteUrl } from "@/lib/site";
import { PASSWORD_MAX, PASSWORD_MIN } from "./schemas";

const appUrl = process.env.BETTER_AUTH_URL ?? process.env.APP_URL ?? "http://localhost:3000";
const isProd = process.env.NODE_ENV === "production";

// Checked when the server runs, not during `next build` (which also sets NODE_ENV=production).
if (isProd && process.env.NEXT_PHASE !== "phase-production-build" && (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32)) {
  throw new Error("BETTER_AUTH_SECRET must be set to at least 32 characters in production");
}

/**
 * Student and admin authentication (PRD §11).
 * Roles are NOT Better Auth fields: they live in User.role, can't be set through any
 * auth endpoint, and are read fresh from the database on every request (lib/auth/session.ts).
 */
export const auth = betterAuth({
  appName: "KAAI",
  baseURL: appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [appUrl],
  database: prismaAdapter(db, { provider: "postgresql" }),
  telemetry: { enabled: false },

  emailAndPassword: {
    enabled: true,
    // No session until the email is verified; duplicate sign-ups get a generic response.
    requireEmailVerification: true,
    minPasswordLength: PASSWORD_MIN,
    maxPasswordLength: PASSWORD_MAX,
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({ template: "reset_password", to: user.email, toUserId: user.id, payload: { name: user.name, url } });
    },
    onPasswordReset: async ({ user }) => {
      await sendEmail({ template: "password_changed", to: user.email, toUserId: user.id, payload: { name: user.name } });
    },
    onExistingUserSignUp: async ({ user }) => {
      await sendEmail({
        template: "existing_account_signup",
        to: user.email,
        toUserId: user.id,
        payload: { name: user.name, loginUrl: absoluteUrl("/login"), resetUrl: absoluteUrl("/forgot-password") },
      });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({ template: "verify_email", to: user.email, toUserId: user.id, payload: { name: user.name, url } });
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refresh expiry at most daily
  },

  // Applies to requests hitting /api/auth/* directly. The site's own forms call
  // auth.api from server actions, which are limited separately in lib/rate-limit.ts.
  rateLimit: {
    enabled: true,
    storage: "memory",
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60 * 60, max: 5 },
      "/request-password-reset": { window: 60 * 60, max: 5 },
      "/send-verification-email": { window: 60 * 60, max: 5 },
      "/reset-password": { window: 60 * 60, max: 10 },
    },
  },

  user: {
    additionalFields: {
      // Sent by the sign-up form; checked and stamped by the hook below.
      termsVersion: { type: "string", required: false, input: true, returned: false },
      termsAcceptedAt: { type: "date", required: false, input: false, returned: false },
    },
  },

  databaseHooks: {
    user: {
      create: {
        // Every account must accept the current Terms and Privacy Policy, even if
        // someone calls the sign-up endpoint directly instead of using the form.
        before: async (user) => {
          if (user.termsVersion !== POLICY_VERSION) return false;
          return { data: { ...user, termsAcceptedAt: new Date() } };
        },
      },
      update: {
        // Acceptance is recorded once at sign-up and can't be rewritten later.
        // Better Auth merges this result into the update, so the fields are blanked
        // with undefined (which the database layer skips) rather than deleted.
        before: async () => ({ data: { termsVersion: undefined, termsAcceptedAt: undefined } }),
      },
    },
    session: {
      create: {
        // Soft-deleted accounts can never start a session.
        before: async (session) => {
          const user = await db.user.findUnique({ where: { id: session.userId }, select: { deletedAt: true } });
          if (!user || user.deletedAt) return false;
        },
      },
    },
  },

  advanced: {
    useSecureCookies: isProd,
    // The production reverse proxy sets X-Real-IP; see lib/http.ts.
    ipAddress: { ipAddressHeaders: ["x-real-ip", "x-forwarded-for"] },
  },

  // Must stay last so cookies set by server actions reach the browser.
  plugins: [nextCookies()],
});
