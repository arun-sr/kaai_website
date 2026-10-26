import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { downloadFilename, isSafeStorageKey, storageConfigFromEnv, storageUrl } from "@/lib/storage/bunny-storage";
import { embedToken, isValidVideoId, signedEmbedUrl, streamConfigFromEnv } from "@/lib/video/bunny";

const VIDEO = "eb1c4f77-0cda-46be-b47d-1118ad7c2ffe";
const config = { libraryId: "759", tokenKey: "4742a81b-bf15-42fe-8b1c-8fdb2a29c5a3" };

describe("Bunny Stream signed embeds", () => {
  it("token is SHA256_HEX(token_key + video_id + expiration), as documented", () => {
    const expected = createHash("sha256").update(`${config.tokenKey}${VIDEO}1456761770`).digest("hex");
    expect(embedToken(config.tokenKey, VIDEO, 1456761770)).toBe(expected);
  });

  it("builds a player.mediadelivery.net URL that expires after the TTL (seconds, not ms)", () => {
    const now = new Date("2026-10-26T10:00:00Z");
    const url = new URL(signedEmbedUrl(config, VIDEO, now, 7200));
    expect(url.origin + url.pathname).toBe(`https://player.mediadelivery.net/embed/759/${VIDEO}`);
    const expires = Number(url.searchParams.get("expires"));
    expect(expires).toBe(Math.floor(now.getTime() / 1000) + 7200);
    expect(url.searchParams.get("token")).toBe(embedToken(config.tokenKey, VIDEO, expires));
  });

  it("never puts the token key itself in the URL", () => {
    expect(signedEmbedUrl(config, VIDEO)).not.toContain(config.tokenKey);
  });

  it("refuses video ids that aren't GUIDs", () => {
    expect(isValidVideoId(VIDEO)).toBe(true);
    expect(() => signedEmbedUrl(config, "../../other")).toThrow();
    expect(() => signedEmbedUrl(config, `${VIDEO}?x=1`)).toThrow();
  });

  it("is off unless both library id and token key are set", () => {
    expect(streamConfigFromEnv({})).toBeNull();
    expect(streamConfigFromEnv({ BUNNY_STREAM_LIBRARY_ID: "759" })).toBeNull();
    expect(streamConfigFromEnv({ BUNNY_STREAM_LIBRARY_ID: "abc", BUNNY_STREAM_TOKEN_KEY: "k" })).toBeNull();
    expect(streamConfigFromEnv({ BUNNY_STREAM_LIBRARY_ID: "759", BUNNY_STREAM_TOKEN_KEY: "k" })).toEqual({ libraryId: "759", tokenKey: "k" });
  });
});

describe("private resource storage", () => {
  const storage = { zone: "kaai-private", apiKey: "secret", host: "storage.bunnycdn.com" };

  it.each([["courses/ml/week 1 notes.pdf"], ["a.zip"]])("accepts %j", (key) => {
    expect(isSafeStorageKey(key)).toBe(true);
  });

  it.each([["../etc/passwd"], ["courses/../../x"], ["/abs/path"], ["a//b"], ["a\\b"], ["ok/<script>.pdf"], [""], ["./x"]])("rejects %j", (key) => {
    expect(isSafeStorageKey(key)).toBe(false);
  });

  it("encodes each path segment and never includes the API key in the URL", () => {
    const url = storageUrl(storage, "courses/ml/week 1 notes.pdf");
    expect(url).toBe("https://storage.bunnycdn.com/kaai-private/courses/ml/week%201%20notes.pdf");
    expect(url).not.toContain("secret");
  });

  it("only accepts Bunny storage hosts", () => {
    expect(storageConfigFromEnv({ BUNNY_STORAGE_ZONE: "z", BUNNY_STORAGE_API_KEY: "k", BUNNY_STORAGE_HOST: "evil.example.com" })).toBeNull();
    expect(storageConfigFromEnv({ BUNNY_STORAGE_ZONE: "z", BUNNY_STORAGE_API_KEY: "k" })?.host).toBe("storage.bunnycdn.com");
    expect(storageConfigFromEnv({ BUNNY_STORAGE_ZONE: "z", BUNNY_STORAGE_API_KEY: "k", BUNNY_STORAGE_HOST: "sg.storage.bunnycdn.com" })?.host).toBe("sg.storage.bunnycdn.com");
  });

  it("makes safe download filenames", () => {
    expect(downloadFilename("Week 1: Notes", "courses/ml/w1.PDF")).toBe("Week 1 Notes.pdf");
    expect(downloadFilename('"; rm -rf', "x.zip")).toBe("rm -rf.zip");
    expect(downloadFilename("slides.pdf", "x.pdf")).toBe("slides.pdf");
  });
});
