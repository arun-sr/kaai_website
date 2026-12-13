import type { RenderedEmail } from "./templates";

export interface OutgoingEmail extends RenderedEmail {
  to: string;
  /** Same key → the provider sends at most once (Resend keeps keys for 24 hours). */
  idempotencyKey?: string;
}

export interface EmailTransport {
  name: string;
  send(email: OutgoingEmail): Promise<{ providerId?: string }>;
}

/** Resend HTTP API. https://resend.com/docs/api-reference/emails/send-email */
export function resendTransport(apiKey: string, from: string, replyTo?: string): EmailTransport {
  return {
    name: "resend",
    async send(email) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(email.idempotencyKey ? { "Idempotency-Key": email.idempotencyKey } : {}),
        },
        body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        // Provider error bodies can include our request; keep only the status and a short message.
        const detail = (await res.text().catch(() => "")).slice(0, 200);
        throw new Error(`Resend responded ${res.status}: ${detail}`);
      }
      const data = (await res.json().catch(() => ({}))) as { id?: string };
      return { providerId: data.id };
    },
  };
}

/** Development only: print the email (including links) to the server console. */
export const logTransport: EmailTransport = {
  name: "log",
  async send(email) {
    console.info(`\n[email:dev] To: ${email.to}\n[email:dev] Subject: ${email.subject}\n${email.text}\n`);
    return {};
  },
};

/** True for http(s)://localhost or 127.0.0.1, with or without a port. */
function isLocalUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function transportFromEnv(env: Record<string, string | undefined> = process.env): EmailTransport {
  // For a local rehearsal of the production stack: print emails to the app log instead of
  // sending them. Refused unless the site runs on localhost, so it can't silence a real site.
  if (env.EMAIL_TRANSPORT === "log") {
    if (env.NODE_ENV === "production" && !isLocalUrl(env.APP_URL)) {
      throw new Error("EMAIL_TRANSPORT=log is only allowed when APP_URL is localhost");
    }
    return logTransport;
  }
  if (env.RESEND_API_KEY) {
    if (!env.EMAIL_FROM) throw new Error("EMAIL_FROM must be set when RESEND_API_KEY is set");
    return resendTransport(env.RESEND_API_KEY, env.EMAIL_FROM, env.EMAIL_REPLY_TO || undefined);
  }
  if (env.NODE_ENV === "production") {
    throw new Error("No email provider configured: set RESEND_API_KEY and EMAIL_FROM");
  }
  return logTransport;
}
