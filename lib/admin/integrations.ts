import { renderEmail } from "@/lib/email/templates";
import { transportFromEnv } from "@/lib/email/transport";
import { isLiveKey } from "@/lib/payments/config";
import { absoluteUrl } from "@/lib/site";

/**
 * What the admin Integrations page shows: which third-party services are configured,
 * what's missing, and a live connection check for each. Never returns a secret value;
 * only whether it's set (Razorpay key ids are public, so the mode is shown).
 */

type Env = Record<string, string | undefined>;

export type IntegrationId = "razorpay" | "bunny_stream" | "bunny_storage" | "email";

export interface IntegrationStatus {
  id: IntegrationId | "cron" | "images" | "tax";
  name: string;
  purpose: string;
  /** ready: everything set · partial: works with limits · missing: not usable yet */
  state: "ready" | "partial" | "missing";
  notes: string[];
  /** Variables in deploy/.env.production that still need a value. */
  missing: string[];
  testable: boolean;
}

const set = (env: Env, key: string) => Boolean(env[key]?.trim());
const missingOf = (env: Env, keys: string[]) => keys.filter((k) => !set(env, k));

export function integrationStatus(env: Env = process.env): IntegrationStatus[] {
  const out: IntegrationStatus[] = [];

  // Razorpay
  {
    const missing = missingOf(env, ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]);
    const keyId = env.RAZORPAY_KEY_ID?.trim();
    const live = isLiveKey(keyId);
    const notes: string[] = [];
    if (keyId) notes.push(live ? "Live mode keys (real money)." : "Test mode keys: no real money moves.");
    if (live && env.PAYMENTS_LIVE_ENABLED !== "true") notes.push("Live keys are set but PAYMENTS_LIVE_ENABLED isn't \"true\", so checkout stays off. This is a safety switch.");
    if (!live && env.PAYMENTS_LIVE_ENABLED === "true") notes.push("PAYMENTS_LIVE_ENABLED is \"true\" but the keys are test keys.");
    notes.push(`Webhook URL to enter in the Razorpay dashboard: ${absoluteUrl("/api/webhooks/razorpay")}`);
    if (!set(env, "RAZORPAY_WEBHOOK_SECRET") && keyId) {
      notes.push("Without the webhook secret, purchases still complete, but refunds and disputes made in the Razorpay dashboard only arrive through the daily checks.");
    }
    const usable = set(env, "RAZORPAY_KEY_ID") && set(env, "RAZORPAY_KEY_SECRET") && (!live || env.PAYMENTS_LIVE_ENABLED === "true");
    out.push({
      id: "razorpay",
      name: "Razorpay (payments)",
      purpose: "Takes payments at checkout, refunds from Orders, and receives payment, refund and dispute events.",
      state: !usable ? "missing" : missing.length ? "partial" : "ready",
      notes,
      missing,
      testable: set(env, "RAZORPAY_KEY_ID") && set(env, "RAZORPAY_KEY_SECRET"),
    });
  }

  // Bunny Stream
  {
    const missing = missingOf(env, ["BUNNY_STREAM_LIBRARY_ID", "BUNNY_STREAM_TOKEN_KEY", "BUNNY_STREAM_API_KEY"]);
    const playback = set(env, "BUNNY_STREAM_LIBRARY_ID") && set(env, "BUNNY_STREAM_TOKEN_KEY");
    const notes: string[] = [];
    if (playback && !set(env, "BUNNY_STREAM_API_KEY")) notes.push("Videos play, but lesson length and processing status aren't read from Bunny when you attach a video.");
    notes.push("In Bunny, turn on token authentication for the library and allow your site's domain as a referrer.");
    out.push({
      id: "bunny_stream",
      name: "Bunny Stream (lesson videos)",
      purpose: "Hosts lesson videos and plays them through signed, expiring links.",
      state: !playback ? "missing" : missing.length ? "partial" : "ready",
      notes,
      missing,
      testable: set(env, "BUNNY_STREAM_LIBRARY_ID") && set(env, "BUNNY_STREAM_API_KEY"),
    });
  }

  // Bunny Storage
  {
    const missing = missingOf(env, ["BUNNY_STORAGE_ZONE", "BUNNY_STORAGE_API_KEY"]);
    out.push({
      id: "bunny_storage",
      name: "Bunny Storage (downloads)",
      purpose: "Keeps lesson downloads (notes, code, datasets) in a private storage zone.",
      state: missing.length ? "missing" : "ready",
      notes: [`Storage host: ${env.BUNNY_STORAGE_HOST?.trim() || "storage.bunnycdn.com (default; set BUNNY_STORAGE_HOST for another region)"}`],
      missing,
      testable: missing.length === 0,
    });
  }

  // Email
  {
    const missing = missingOf(env, ["RESEND_API_KEY", "EMAIL_FROM"]);
    const notes: string[] = [];
    if (env.EMAIL_TRANSPORT === "log") notes.push("EMAIL_TRANSPORT=log: emails are printed to the server log, not sent (local rehearsal only).");
    notes.push(`Staff alerts go to ${env.ADMIN_ALERT_EMAIL?.trim() || "the academy's main email address (set ADMIN_ALERT_EMAIL to change it)"}.`);
    notes.push("In Resend, verify your domain (SPF and DKIM records) before sending, or emails land in spam.");
    out.push({
      id: "email",
      name: "Resend (email)",
      purpose: "Sends sign-up verification, password resets, receipts, refund and certificate emails, and staff alerts.",
      state: env.EMAIL_TRANSPORT === "log" ? "partial" : missing.length ? "missing" : "ready",
      notes,
      missing,
      testable: env.EMAIL_TRANSPORT === "log" || missing.length === 0,
    });
  }

  out.push({
    id: "images",
    name: "Image CDN (course thumbnails)",
    purpose: "Lets the site resize course thumbnails hosted on your Bunny pull zone.",
    state: set(env, "IMAGE_CDN_HOST") ? "ready" : "partial",
    notes: [
      set(env, "IMAGE_CDN_HOST") ? `Host: ${env.IMAGE_CDN_HOST}` : "Not set: thumbnails from other hosts still show, just without resizing.",
      "Read when the site is built, so redeploy after changing it.",
    ],
    missing: missingOf(env, ["IMAGE_CDN_HOST"]),
    testable: false,
  });

  out.push({
    id: "cron",
    name: "Scheduled jobs",
    purpose: "Sends queued emails, checks unfinished payments and missed refunds, and deletes old data on schedule.",
    state: set(env, "CRON_SECRET") ? "ready" : "missing",
    notes: ["Run by the cron container on the server (deploy/crontab)."],
    missing: missingOf(env, ["CRON_SECRET"]),
    testable: false,
  });

  const taxMode = env.TAX_MODE?.trim() || "none";
  out.push({
    id: "tax",
    name: "GST",
    purpose: "Whether GST is added to prices.",
    state: "ready",
    notes: [taxMode === "none" ? "No GST is charged (KAAI isn't GST-registered). The price shown is the total." : `GST mode ${taxMode} at ${Number(env.TAX_RATE_BPS ?? 0) / 100}%.`],
    missing: [],
    testable: false,
  });

  return out;
}

export interface CheckResult {
  ok: boolean;
  message: string;
}

const describeFailure = (service: string, err: unknown) =>
  `${service} couldn't be reached: ${err instanceof Error ? err.message : String(err)}. Check the server's internet access and try again.`;

/** A live, read-only call to the service with the configured keys (email sends one test message). */
export async function checkIntegration(id: IntegrationId, opts: { env?: Env; fetch?: typeof fetch; adminEmail?: string } = {}): Promise<CheckResult> {
  const env = opts.env ?? process.env;
  const doFetch = opts.fetch ?? fetch;
  const timeout = () => AbortSignal.timeout(15_000);

  switch (id) {
    case "razorpay": {
      const keyId = env.RAZORPAY_KEY_ID?.trim();
      const secret = env.RAZORPAY_KEY_SECRET?.trim();
      if (!keyId || !secret) return { ok: false, message: "Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET first." };
      try {
        const res = await doFetch("https://api.razorpay.com/v1/orders?count=1", {
          headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}` },
          signal: timeout(),
        });
        if (res.ok) return { ok: true, message: `Razorpay accepted the ${isLiveKey(keyId) ? "live" : "test"} keys.` };
        if (res.status === 401) return { ok: false, message: "Razorpay rejected the key id or secret. Copy both again from Razorpay → Account & Settings → API Keys." };
        return { ok: false, message: `Razorpay answered with status ${res.status}.` };
      } catch (err) {
        return { ok: false, message: describeFailure("Razorpay", err) };
      }
    }
    case "bunny_stream": {
      const lib = env.BUNNY_STREAM_LIBRARY_ID?.trim();
      const key = env.BUNNY_STREAM_API_KEY?.trim();
      if (!lib || !key) return { ok: false, message: "Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY first." };
      try {
        const res = await doFetch(`https://video.bunnycdn.com/library/${encodeURIComponent(lib)}/videos?page=1&itemsPerPage=1`, {
          headers: { AccessKey: key, Accept: "application/json" },
          signal: timeout(),
        });
        if (res.ok) {
          const body = (await res.json().catch(() => ({}))) as { totalItems?: number };
          return { ok: true, message: `Bunny Stream library ${lib} is reachable${typeof body.totalItems === "number" ? ` (${body.totalItems} videos)` : ""}.` };
        }
        if (res.status === 401 || res.status === 403) return { ok: false, message: "Bunny rejected the Stream API key. Use the library's own API key (Stream → library → API), not the account key." };
        if (res.status === 404) return { ok: false, message: "Bunny doesn't know that library id. Check BUNNY_STREAM_LIBRARY_ID." };
        return { ok: false, message: `Bunny Stream answered with status ${res.status}.` };
      } catch (err) {
        return { ok: false, message: describeFailure("Bunny Stream", err) };
      }
    }
    case "bunny_storage": {
      const zone = env.BUNNY_STORAGE_ZONE?.trim();
      const key = env.BUNNY_STORAGE_API_KEY?.trim();
      const host = env.BUNNY_STORAGE_HOST?.trim() || "storage.bunnycdn.com";
      if (!zone || !key) return { ok: false, message: "Set BUNNY_STORAGE_ZONE and BUNNY_STORAGE_API_KEY first." };
      try {
        const res = await doFetch(`https://${host}/${encodeURIComponent(zone)}/`, { headers: { AccessKey: key, Accept: "application/json" }, signal: timeout() });
        if (res.ok) return { ok: true, message: `Bunny Storage zone ${zone} is reachable.` };
        if (res.status === 401) return { ok: false, message: "Bunny rejected the storage password. Use the zone's FTP & API password, and check the region host." };
        if (res.status === 404) return { ok: false, message: "Bunny doesn't know that storage zone on this host. Check BUNNY_STORAGE_ZONE and BUNNY_STORAGE_HOST." };
        return { ok: false, message: `Bunny Storage answered with status ${res.status}.` };
      } catch (err) {
        return { ok: false, message: describeFailure("Bunny Storage", err) };
      }
    }
    case "email": {
      if (!opts.adminEmail) return { ok: false, message: "No address to send the test to." };
      try {
        const transport = transportFromEnv(env);
        const rendered = renderEmail("admin_alert", {
          title: "Test email from the Integrations page",
          lines: ["If you're reading this, email sending works.", "Check that it arrived in the inbox rather than spam."],
          url: absoluteUrl("/admin/integrations"),
        });
        await transport.send({ ...rendered, to: opts.adminEmail });
        return transport.name === "log"
          ? { ok: true, message: "Test email printed to the server log (EMAIL_TRANSPORT=log)." }
          : { ok: true, message: `Test email sent to ${opts.adminEmail}. Check the inbox and the spam folder.` };
      } catch (err) {
        return { ok: false, message: `Sending failed: ${err instanceof Error ? err.message : String(err)}` };
      }
    }
  }
}
