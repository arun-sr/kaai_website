/**
 * Private file storage for downloadable lesson resources (PDFs, code, datasets).
 * Files live in a Bunny Storage zone with no public pull zone. The app checks the
 * student's access, then streams the file through the server using the storage API
 * key, so a resource never has a public or guessable URL (PRD §2.7, §10).
 * Docs: https://docs.bunny.net/reference/storage-api
 */

export interface StorageConfig {
  zone: string;
  apiKey: string;
  /** Region endpoint, e.g. storage.bunnycdn.com or sg.storage.bunnycdn.com. */
  host: string;
}

export function storageConfigFromEnv(env: Record<string, string | undefined> = process.env): StorageConfig | null {
  const zone = env.BUNNY_STORAGE_ZONE?.trim();
  const apiKey = env.BUNNY_STORAGE_API_KEY?.trim();
  const host = env.BUNNY_STORAGE_HOST?.trim() || "storage.bunnycdn.com";
  if (!zone || !apiKey || !/^[a-z0-9-]+$/i.test(zone) || !/^[a-z0-9.-]+\.bunnycdn\.com$/i.test(host)) return null;
  return { zone, apiKey, host };
}

/** Storage keys are relative paths like "courses/ml-basics/week1-notes.pdf". */
export function isSafeStorageKey(key: string): boolean {
  if (!key || key.length > 512 || key.startsWith("/") || key.includes("\\")) return false;
  return key.split("/").every((part) => part !== "" && part !== "." && part !== ".." && /^[A-Za-z0-9._ -]+$/.test(part));
}

export function storageUrl(config: StorageConfig, key: string): string {
  if (!isSafeStorageKey(key)) throw new Error("Unsafe storage key");
  return `https://${config.host}/${config.zone}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** Fetch a stored file. Returns the provider response (caller streams the body). */
export async function fetchStoredFile(config: StorageConfig, key: string, doFetch: typeof fetch = fetch): Promise<Response> {
  return doFetch(storageUrl(config, key), { headers: { AccessKey: config.apiKey }, signal: AbortSignal.timeout(30_000) });
}

/** A safe download filename: keep letters, digits, dots, dashes and spaces. */
export function downloadFilename(title: string, key: string): string {
  const ext = key.includes(".") ? key.slice(key.lastIndexOf(".")).toLowerCase().replace(/[^a-z0-9.]/g, "").slice(0, 10) : "";
  const base = title.replace(/[^A-Za-z0-9 ._-]+/g, "").trim().replace(/\s+/g, " ").slice(0, 80) || "resource";
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}
