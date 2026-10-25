import { isIP } from "node:net";

/**
 * Best-effort client IP for rate limiting.
 * In production the app sits behind one reverse proxy (Caddy/Nginx) that sets
 * X-Real-IP to the connecting address and appends it to X-Forwarded-For. We prefer
 * X-Real-IP, then the LAST X-Forwarded-For hop (the one our proxy added); earlier
 * hops are client-supplied and can be spoofed.
 */
export function clientIp(headers: Headers): string {
  const real = headers.get("x-real-ip")?.trim();
  if (real && isIP(real)) return real;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const last = forwarded.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
    if (last && isIP(last)) return last;
  }
  return "unknown";
}
