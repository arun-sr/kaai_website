import type { VideoStatus } from "@/generated/prisma/client";
import { isValidVideoId } from "./bunny";

/**
 * Bunny Stream management API, used by admins to read a video's processing state
 * and length. Docs: https://bunny.net/docs/reference/video_getvideo
 */

export interface StreamApiConfig {
  libraryId: string;
  apiKey: string;
}

export function streamApiConfigFromEnv(env: Record<string, string | undefined> = process.env): StreamApiConfig | null {
  const libraryId = env.BUNNY_STREAM_LIBRARY_ID?.trim();
  const apiKey = env.BUNNY_STREAM_API_KEY?.trim();
  return libraryId && apiKey && /^\d+$/.test(libraryId) ? { libraryId, apiKey } : null;
}

/**
 * Bunny's VideoModelStatus: 0 Created, 1 Uploaded, 2 Processing, 3 Transcoding,
 * 4 Finished, 5 Error, 6 UploadFailed, 7 JitSegmenting, 8 JitPlaylistsCreated.
 * "Playlists created" means it can already be streamed, so it counts as ready.
 */
export function mapBunnyStatus(status: number): VideoStatus {
  if (status === 4 || status === 8) return "READY";
  if (status === 5 || status === 6) return "FAILED";
  return "PROCESSING";
}

export interface BunnyVideoInfo {
  status: VideoStatus;
  lengthSec: number | null;
  captionsAvailable: boolean;
  title: string | null;
}

export async function fetchVideoInfo(config: StreamApiConfig, videoId: string, doFetch: typeof fetch = fetch): Promise<BunnyVideoInfo> {
  if (!isValidVideoId(videoId)) throw new Error("Invalid Bunny video id");
  const res = await doFetch(`https://video.bunnycdn.com/library/${config.libraryId}/videos/${videoId}`, {
    headers: { AccessKey: config.apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) throw new Error("That video id doesn't exist in the Bunny library.");
  if (!res.ok) throw new Error(`Bunny responded ${res.status}`);
  const v = (await res.json()) as { status?: number; length?: number; captions?: unknown[]; title?: string };
  return {
    status: mapBunnyStatus(Number(v.status ?? 0)),
    lengthSec: typeof v.length === "number" && v.length > 0 ? Math.round(v.length) : null,
    captionsAvailable: Array.isArray(v.captions) && v.captions.length > 0,
    title: typeof v.title === "string" ? v.title : null,
  };
}
