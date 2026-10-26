import { createHash } from "node:crypto";

/**
 * Bunny Stream playback (PRD §10).
 * Paid lessons are played through a signed embed URL that expires, so the page
 * source never contains a permanent playback link. Token authentication must be
 * enabled on the Bunny library (Security → Embed view token authentication).
 * Docs: https://bunny.net/docs/stream-embed-token-authentication
 */

export const EMBED_HOST = "https://player.mediadelivery.net";
/** Long enough to watch a lesson; short enough that a copied link soon stops working. */
export const PLAYBACK_TTL_SEC = 2 * 60 * 60;

export interface StreamConfig {
  libraryId: string;
  tokenKey: string;
}

export function streamConfigFromEnv(env: Record<string, string | undefined> = process.env): StreamConfig | null {
  const libraryId = env.BUNNY_STREAM_LIBRARY_ID?.trim();
  const tokenKey = env.BUNNY_STREAM_TOKEN_KEY?.trim();
  if (!libraryId || !tokenKey || !/^\d+$/.test(libraryId)) return null;
  return { libraryId, tokenKey };
}

/** Bunny video ids are GUIDs; anything else is refused rather than put into a URL. */
export function isValidVideoId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/** token = SHA256_HEX(token_security_key + video_id + expiration), expiration in UNIX seconds. */
export function embedToken(tokenKey: string, videoId: string, expiresSec: number): string {
  return createHash("sha256").update(`${tokenKey}${videoId}${expiresSec}`, "utf8").digest("hex");
}

export function signedEmbedUrl(config: StreamConfig, videoId: string, now = new Date(), ttlSec = PLAYBACK_TTL_SEC): string {
  if (!isValidVideoId(videoId)) throw new Error("Invalid Bunny video id");
  const expires = Math.floor(now.getTime() / 1000) + ttlSec;
  const url = new URL(`${EMBED_HOST}/embed/${config.libraryId}/${videoId}`);
  url.searchParams.set("token", embedToken(config.tokenKey, videoId, expires));
  url.searchParams.set("expires", String(expires));
  return url.toString();
}
