// BUG 489: at a lower quality Plex was always asked for the first version of a film.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { MediaServerItem } from "../src/lib/media-server/types.ts";

type PlexAdapter = import("../src/lib/media-server/plex.ts").PlexAdapter;

const asked: URL[] = [];
let away = false;
const part = (key: string) => ({ key, file: `/films/${key}.mkv` });
const film = {
  type: "movie",
  ratingKey: 5,
  title: "Film",
  Media: [
    { videoResolution: "4k", height: 2160, width: 3840, bitrate: 60000, Part: [part("a")] },
    {
      videoResolution: "1080",
      height: 1080,
      width: 1920,
      bitrate: 9000,
      Part: [part("b"), part("c")],
    },
  ],
};
/** The adapter itself. Node can't read its short form of a constructor, so it is translated first. */
const { outputText } = ts.transpileModule(readFileSync("src/lib/media-server/plex.ts", "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
const own: Record<string, unknown> = {
  "./connections": { mediaServerToken: () => "token" },
  "./transport": {
    normalizeServerOrigin: (origin: string) => origin,
    mediaServerRequest: async (origin: string, path: string) => {
      const url = new URL(path.replace(/^\/+/, ""), `${origin}/`);
      asked.push(url);
      if (away && !url.pathname.includes("/transcode/")) throw new Error("Server away");
      const converts = url.pathname.includes("/transcode/");
      return { status: 200, body: { MediaContainer: converts ? {} : { Metadata: [film] } } };
    },
  },
  "./quality": await import("../src/lib/media-server/quality.ts"),
  "@/lib/episode-span": await import("../src/lib/episode-span.ts"),
};
const lib = {} as { PlexAdapter: new () => PlexAdapter };
new Function("require", "exports", outputText)((name: string) => own[name], lib);
const library = { id: "1", connectionId: "home", name: "Films", kind: "movie", enabled: true };
const connection = {
  id: "home",
  origin: "http://192.0.2.1:32400",
  directPlay: true,
  transcodeFallback: true,
};

test("Plex converts the version that was chosen", async () => {
  const {
    items: [item],
  } = await new lib.PlexAdapter().synchronize(connection as never, library as never);
  // As it was kept before Pier wrote down the places.
  const older = { ...item, versions: item.versions.map(({ place: _, ...version }) => version) };
  for (const from of [item, older])
    for (const [versionId, place] of [
      ["a", "0/0"],
      ["b", "1/0"],
      ["c", "1/1"],
    ]) {
      asked.length = 0;
      const { url } = await new lib.PlexAdapter().playback(connection as never, from as never, {
        versionId,
        quality: "720p-4",
      });
      for (const one of [new URL(url), asked.find((u) => u.pathname.includes("/transcode/"))!])
        assert.equal(
          `${one.searchParams.get("mediaIndex")}/${one.searchParams.get("partIndex")}`,
          place,
        );
    }
});

test("a version that came or went since the last look doesn't make Plex convert another", async () => {
  const adapter = new lib.PlexAdapter();
  const {
    items: [item],
  } = await adapter.synchronize(connection as never, library as never);
  // One with subtitles is complete, so nothing else would have it looked up again.
  const subtitles = [{ id: "s", language: "en", url: "/s.srt" }];
  const kept = { ...item, versions: item.versions.map((one) => ({ ...one, subtitles })) };
  const wants = { versionId: "b", quality: "720p-4" } as const;
  const place = async (from: MediaServerItem) => {
    const { url } = await adapter.playback(connection as never, from, wants);
    return new URL(url).searchParams.get("mediaIndex");
  };
  film.Media.unshift({ ...film.Media[0], Part: [part("new")] });
  try {
    assert.equal(await place(kept), "2");
  } finally {
    film.Media.shift();
  }
  away = true;
  try {
    assert.equal(await place(kept), "1");
    // Kept before places were written down: which of the two it is can't be known.
    const older = { ...item, versions: item.versions.map(({ place: _, ...one }) => one) };
    await assert.rejects(place(older), /Server away/);
  } finally {
    away = false;
  }
});
