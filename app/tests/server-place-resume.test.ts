import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 451: a film half watched in the Plex or Jellyfin app started at zero in Pier.
globalThis.fetch = (async () => {
  throw new Error("no network in this test");
}) as typeof fetch;
const source = `export const mediaServerAdapter = () => ({ playback: async () => ({
  url: "http://127.0.0.1:9/film", versionId: "v", direct: true, effectiveQuality: "original" }) });`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "./sync" && context.parentURL?.includes("media-server")
      ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
      : next(specifier, context),
});
const { createMediaServerPlayerSrc } = await import("../src/lib/media-server/playback");
const { readResumeEntry, saveResumeMs } = await import("../src/lib/resume");
const { savePlayback } = await import("../src/lib/playback-history");
const { resolveStartMs } = await import("../src/lib/player/resume-start");
type Args = Parameters<typeof createMediaServerPlayerSrc>[0];

const MIN = 60_000;
const connection = {
  id: "home",
  provider: "jellyfin",
  name: "Home",
  origin: "http://127.0.0.1:9",
  accessToken: "made-up",
  userId: "u",
} as unknown as Args["connection"];
const play = (progress: object | undefined, more: Partial<Args> = {}) =>
  createMediaServerPlayerSrc({
    meta: { id: "tt1", type: "movie", name: "Film" },
    connection,
    item: { id: "i", identity: {}, versions: [], progress },
    ...more,
  } as unknown as Args);
const start = async (season?: number, episode?: number) =>
  (
    await resolveStartMs({
      metaId: "tt1",
      authKey: null,
      imdbId: null,
      imdbVerified: false,
      openingVid: null,
      season,
      episode,
    })
  ).ms;
const place = (minutes: number, ago: number) => ({
  positionMs: minutes * MIN,
  played: false,
  updatedAt: Date.now() - ago * MIN,
});
test.beforeEach(() => localStorage.clear());

test("a film goes on from the place reached in the server's own app", async () => {
  await play(place(40, 60));
  assert.equal(await start(), 40 * MIN);
});

test("an episode keeps its own place", async () => {
  await play(place(12, 60), { episode: { season: 2, episode: 3 } as Args["episode"] });
  assert.equal(await start(2, 3), 12 * MIN);
  assert.equal(await start(2, 4), 0);
});

test("the newest of the server's place and Pier's own is used", async () => {
  saveResumeMs("tt1", 55 * MIN);
  await play(place(40, 60));
  assert.equal(await start(), 55 * MIN);
  localStorage.clear();
  const old = Date.now() - 600 * MIN;
  saveResumeMs(
    "tt1",
    5 * MIN,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    old,
  );
  await play(place(40, 60));
  assert.equal(await start(), 40 * MIN);
});

test("a server clock that runs ahead can't outrank what is watched later", async () => {
  await play(place(40, -600));
  assert.ok(readResumeEntry("tt1")!.t <= Date.now());
});

test("no place, or one given along, writes nothing", async () => {
  await play(undefined);
  await play({ ...place(0, 1) });
  await play(place(40, 60), { startPositionMs: 7 * MIN });
  assert.equal(readResumeEntry("tt1"), null);
});

test("a film finished here since does not go back to the older place", async () => {
  savePlayback("tt1", { title: "Film" });
  await play(place(40, 60));
  assert.equal(await start(), 0);
});
