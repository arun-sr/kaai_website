import { absoluteUrl, site } from "@/lib/site";

/**
 * Transactional email templates. Each one renders a subject, plain text and HTML.
 * Payload values are escaped before going into HTML. Emails never contain passwords
 * or payment details (PRD §17).
 */

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

interface Templates {
  verify_email: { name: string; url: string };
  reset_password: { name: string; url: string };
  password_changed: { name: string; supportEmail?: string };
  existing_account_signup: { name: string; loginUrl: string; resetUrl: string };
  purchase_confirmation: { name: string; orderRef: string; items: string[]; total: string; dashboardUrl: string };
  refund_processed: { name: string; orderRef: string; amount: string; accessRemoved: boolean; supportEmail?: string };
  enrollment_granted: { name: string; courseTitle: string; learnUrl: string };
  refund_request_received: { name: string; orderRef: string; withinPolicy: boolean };
  admin_alert: { title: string; lines: string[]; url: string };
  certificate_issued: { name: string; courseTitle: string; url: string };
}

export type TemplateName = keyof Templates;
export type TemplatePayload<T extends TemplateName> = Templates[T];

/** Payload keys that hold one-time links; they are removed from the outbox once the email is sent. */
export const SENSITIVE_KEYS: Record<TemplateName, readonly string[]> = {
  verify_email: ["url"],
  reset_password: ["url"],
  password_changed: [],
  existing_account_signup: [],
  purchase_confirmation: [],
  refund_processed: [],
  enrollment_granted: [],
  refund_request_received: [],
  admin_alert: [],
  certificate_issued: [],
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(heading: string, paragraphs: string[], button?: { label: string; url: string }): string {
  const body = paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.6">${p}</p>`).join("");
  const cta = button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(button.url)}" style="background:#4dd5e8;color:#0d4573;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:700;display:inline-block">${escapeHtml(button.label)}</a></p>
       <p style="margin:0 0 16px;font-size:13px;color:#555">If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all">${escapeHtml(button.url)}</span></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:#f4f7fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a2b3c">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 24px;font-weight:800;color:#0d4573">${escapeHtml(site.name)} (${site.shortName})</p>
<h1 style="margin:0 0 16px;font-size:22px;color:#0d4573">${escapeHtml(heading)}</h1>
${body}${cta}
<p style="margin:24px 0 0;font-size:13px;color:#555">${escapeHtml(site.name)} · ${escapeHtml(site.address.display)} · ${escapeHtml(site.email)}<br>
You're receiving this because of activity on your KAAI account. <a href="${escapeHtml(absoluteUrl("/privacy"))}" style="color:#555">Privacy Policy</a> · <a href="${escapeHtml(absoluteUrl("/contact"))}" style="color:#555">Contact us</a></p>
</td></tr></table></td></tr></table></body></html>`;
}

const footerText = `\n\n— ${site.name} (${site.shortName})\n${site.address.display}\n${site.email}\nPrivacy Policy: ${absoluteUrl("/privacy")}`;

export function renderEmail<T extends TemplateName>(template: T, payload: TemplatePayload<T>): RenderedEmail {
  switch (template) {
    case "verify_email": {
      const p = payload as Templates["verify_email"];
      return {
        subject: "Verify your email for KAAI",
        text: `Hi ${p.name},\n\nPlease confirm your email address to finish creating your KAAI account:\n${p.url}\n\nThis link expires in 1 hour. If you didn't create an account, you can ignore this email.${footerText}`,
        html: layout(
          "Verify your email",
          [`Hi ${escapeHtml(p.name)},`, "Please confirm your email address to finish creating your KAAI account. This link expires in 1 hour.", "If you didn't create an account, you can ignore this email."],
          { label: "Verify email", url: p.url },
        ),
      };
    }
    case "reset_password": {
      const p = payload as Templates["reset_password"];
      return {
        subject: "Reset your KAAI password",
        text: `Hi ${p.name},\n\nWe received a request to reset your password. Choose a new one here:\n${p.url}\n\nThis link expires in 1 hour. If you didn't ask for this, you can ignore this email — your password won't change.${footerText}`,
        html: layout(
          "Reset your password",
          [`Hi ${escapeHtml(p.name)},`, "We received a request to reset your password. This link expires in 1 hour.", "If you didn't ask for this, you can ignore this email — your password won't change."],
          { label: "Choose a new password", url: p.url },
        ),
      };
    }
    case "password_changed": {
      const p = payload as Templates["password_changed"];
      const support = p.supportEmail ?? site.email;
      return {
        subject: "Your KAAI password was changed",
        text: `Hi ${p.name},\n\nThe password for your KAAI account was just changed. If this was you, there's nothing else to do.\n\nIf you didn't change it, reset your password straight away and contact us at ${support}.${footerText}`,
        html: layout("Your password was changed", [
          `Hi ${escapeHtml(p.name)},`,
          "The password for your KAAI account was just changed. If this was you, there's nothing else to do.",
          `If you didn't change it, reset your password straight away and contact us at ${escapeHtml(support)}.`,
        ]),
      };
    }
    case "existing_account_signup": {
      const p = payload as Templates["existing_account_signup"];
      return {
        subject: "You already have a KAAI account",
        text: `Hi ${p.name},\n\nSomeone tried to create a new KAAI account with this email address. You already have an account, so nothing was changed.\n\nSign in: ${p.loginUrl}\nForgot your password? ${p.resetUrl}\n\nIf this wasn't you, you can ignore this email.${footerText}`,
        html: layout(
          "You already have an account",
          [
            `Hi ${escapeHtml(p.name)},`,
            "Someone tried to create a new KAAI account with this email address. You already have an account, so nothing was changed.",
            `Forgot your password? <a href="${escapeHtml(p.resetUrl)}">Reset it here</a>. If this wasn't you, you can ignore this email.`,
          ],
          { label: "Sign in", url: p.loginUrl },
        ),
      };
    }
    case "purchase_confirmation": {
      const p = payload as Templates["purchase_confirmation"];
      const list = p.items.map((t) => `• ${t}`).join("\n");
      return {
        subject: `You're enrolled — order ${p.orderRef}`,
        text: `Hi ${p.name},\n\nThank you for your purchase. Your payment is confirmed and your course is ready.\n\nOrder: ${p.orderRef}\n${list}\nTotal paid: ${p.total} (one-time payment)\n\nStart learning: ${p.dashboardUrl}\n\nYou have lifetime access to this course, including its future updates, under the course access terms. Sign in with this email address any time to continue.${footerText}`,
        html: layout(
          "You're enrolled",
          [
            `Hi ${escapeHtml(p.name)},`,
            "Thank you for your purchase. Your payment is confirmed and your course is ready.",
            `<strong>Order:</strong> ${escapeHtml(p.orderRef)}<br>${p.items.map((t) => escapeHtml(t)).join("<br>")}<br><strong>Total paid:</strong> ${escapeHtml(p.total)} (one-time payment)`,
            "You have lifetime access to this course, including its future updates, under the course access terms. Sign in with this email address any time to continue.",
          ],
          { label: "Start learning", url: p.dashboardUrl },
        ),
      };
    }
    case "refund_processed": {
      const p = payload as Templates["refund_processed"];
      const support = p.supportEmail ?? site.email;
      const access = p.accessRemoved
        ? "As this was a full refund, the course has been removed from your account."
        : "Your access to the course is unchanged.";
      return {
        subject: `Refund processed — order ${p.orderRef}`,
        text: `Hi ${p.name},\n\nWe've processed a refund of ${p.amount} for order ${p.orderRef}. Depending on your bank, it can take 5–7 working days to appear.\n\n${access}\n\nQuestions? Contact us at ${support} and mention your order reference.${footerText}`,
        html: layout("Refund processed", [
          `Hi ${escapeHtml(p.name)},`,
          `We've processed a refund of <strong>${escapeHtml(p.amount)}</strong> for order ${escapeHtml(p.orderRef)}. Depending on your bank, it can take 5–7 working days to appear.`,
          escapeHtml(access),
          `Questions? Contact us at ${escapeHtml(support)} and mention your order reference.`,
        ]),
      };
    }
    case "enrollment_granted": {
      const p = payload as Templates["enrollment_granted"];
      return {
        subject: `You now have access to ${p.courseTitle}`,
        text: `Hi ${p.name},\n\nKAAI has given you access to “${p.courseTitle}”. It's in My Learning whenever you sign in with this email address:\n${p.learnUrl}${footerText}`,
        html: layout(
          "Your course is ready",
          [`Hi ${escapeHtml(p.name)},`, `KAAI has given you access to <strong>${escapeHtml(p.courseTitle)}</strong>. It's in My Learning whenever you sign in with this email address.`],
          { label: "Start learning", url: p.learnUrl },
        ),
      };
    }
    case "refund_request_received": {
      const p = payload as Templates["refund_request_received"];
      const policy = p.withinPolicy
        ? "Your request appears to be within our standard refund policy."
        : "Your request is outside the standard refund window, so we'll review it individually.";
      return {
        subject: `We received your refund request — order ${p.orderRef}`,
        text: `Hi ${p.name},\n\nWe've received your refund request for order ${p.orderRef}. ${policy} We'll reply within 2 working days. Your access is unchanged while we review it.\n\nRefund policy: ${absoluteUrl("/refund-policy")}${footerText}`,
        html: layout("Refund request received", [
          `Hi ${escapeHtml(p.name)},`,
          `We've received your refund request for order <strong>${escapeHtml(p.orderRef)}</strong>. ${escapeHtml(policy)}`,
          "We'll reply within 2 working days. Your access is unchanged while we review it.",
          `<a href="${escapeHtml(absoluteUrl("/refund-policy"))}">Read the refund policy</a>`,
        ]),
      };
    }
    case "certificate_issued": {
      const p = payload as Templates["certificate_issued"];
      return {
        subject: `Your certificate for ${p.courseTitle}`,
        text: `Hi ${p.name},\n\nCongratulations on completing “${p.courseTitle}”. Your certificate of completion is ready. You can print it, save it as a PDF, or share this link so anyone can verify it:\n${p.url}${footerText}`,
        html: layout(
          "Congratulations — your certificate is ready",
          [
            `Hi ${escapeHtml(p.name)},`,
            `You've completed <strong>${escapeHtml(p.courseTitle)}</strong>. Your certificate of completion is ready.`,
            "Print it or save it as a PDF, and share its link with anyone who wants to verify it.",
          ],
          { label: "View your certificate", url: p.url },
        ),
      };
    }
    case "admin_alert": {
      const p = payload as Templates["admin_alert"];
      return {
        subject: `[KAAI admin] ${p.title}`,
        text: `${p.title}\n\n${p.lines.join("\n")}\n\n${p.url}`,
        html: layout(p.title, p.lines.map((l) => escapeHtml(l)), { label: "Open in admin", url: p.url }),
      };
    }
  }
  throw new Error(`Unknown email template: ${String(template)}`);
}
