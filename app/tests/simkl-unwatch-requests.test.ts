import assert from "node:assert/strict";
import { createServer } from "node:http";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { after, beforeEach, test } from "node:test";
import "./helpers/picker-dom.tsx";

// What an untick on the phone really sends to Simkl. The question on the phone may only promise
// what is seen here, so a stand-in for Simkl keeps a small library and writes down every change.
type Seen = Record<string, number[]>;
let films: Record<string, string> = {};
let shows: Record<string, Seen> = {};
let paused: any[] = [];
let changes: Array<{ path: string; body: any }> = [];

const at = "2026-01-01T00:00:00Z";
const server = createServer((request, response) => {
  let text = "";
  request.on("data", (part) => (text += part));
  request.on("end", () => {
    const path = new URL(request.url!, "http://simkl").pathname;
    const body = text ? JSON.parse(text) : null;
    const answer = (value: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(value));
    };
    if (path === "/sync/activities") return answer({ all: `${Math.random()}` });
    if (path.startsWith("/sync/all-items"))
      return answer({
        movies: Object.entries(films).map(([imdb, status]) => ({
          status,
          movie: { title: imdb, ids: { imdb } },
        })),
        shows: Object.entries(shows).map(([imdb, seasons]) => ({
          status: "completed",
          show: { title: imdb, ids: { imdb } },
          seasons: Object.entries(seasons).map(([number, episodes]) => ({
            number: Number(number),
            episodes: episodes.map((ep) => ({ number: ep, watched_at: at })),
          })),
        })),
        anime: [],
      });
    if (path === "/sync/playback" && request.method === "GET") return answer(paused);
    // Every other call counts, so nothing that changes the account can slip by.
    changes.push({ path, body });
    const deleted = {
      movies: body?.movies?.length ?? 0,
      episodes: (body?.shows ?? [])
        .flatMap((show: any) => show.seasons ?? [])
        .flatMap((season: any) => season.episodes ?? []).length,
    };
    return answer({ deleted, not_found: { movies: [], shows: [], episodes: [] } });
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
after(() => server.close());
const standIn = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const realFetch = globalThis.fetch;
const videos = [
  { id: "s0", season: 0, episode: 1, released: "2020-01-01" },
  { id: "a", season: 1, episode: 1, released: "2020-01-01" },
  { id: "b", season: 1, episode: 2, released: "2020-01-02" },
  { id: "c", season: 2, episode: 1, released: "2020-01-03" },
];
globalThis.fetch = (async (input: any, init?: RequestInit) => {
  const url = String(input?.url ?? input);
  if (url.startsWith("https://api.simkl.com/"))
    return realFetch(url.replace("https://api.simkl.com", standIn), init);
  if (url.includes("/meta/series/"))
    return Response.json({ meta: { id: "tt100", type: "series", name: "Show", videos } });
  return new Response("{}", { status: 404 });
}) as typeof fetch;

// Some of the app's own files need more than leaving the types out.
registerHooks({
  load: (url, context, next) => {
    const file = next(url, context);
    if (file.format !== "module-typescript" || !url.includes("/src/")) return file;
    const text = Buffer.from(file.source as Uint8Array).toString("utf8");
    const source = stripTypeScriptTypes(text, { mode: "transform" });
    return { ...file, format: "module", source };
  },
});
const { setSession } = await import("../src/lib/simkl/session.ts");
const { setWatchedFlagAcknowledged } = await import("../src/lib/watched-flag.ts");
const { runLibraryAction } = await import("../src/lib/remote/library-commands.ts");

let account = 0;
beforeEach(() => {
  films = {};
  shows = {};
  paused = [];
  changes = [];
  account += 1;
  setSession({ accessToken: `token-${account}`, username: `user-${account}` });
});

const untick = (metaId: string, metaType: string, imdbId?: string) =>
  runLibraryAction({
    action: "libraryAction",
    metaId,
    metaType,
    name: "Title",
    imdbId,
    op: { kind: "watched", on: false },
  } as any);

test("a show: the watched episodes leave the Simkl history, the show itself is not named for removal", async () => {
  shows = { tt100: { 1: [1, 2] } };
  setWatchedFlagAcknowledged("tt100", true);
  await untick("tt100", "series");
  assert.deepEqual(changes, [
    {
      path: "/sync/history/remove",
      body: {
        shows: [
          {
            ids: { imdb: "tt100" },
            seasons: [{ number: 1, episodes: [{ number: 1 }, { number: 2 }] }],
          },
        ],
      },
    },
  ]);
});

test("a show Simkl has not seen: nothing is sent", async () => {
  setWatchedFlagAcknowledged("tt100", true);
  await untick("tt100", "series");
  assert.deepEqual(changes, []);
});

test("an anime found through IMDb: nothing is sent", async () => {
  shows = { tt100: { 1: [1, 2] } };
  setWatchedFlagAcknowledged("tt100", true);
  await untick("tt100", "anime", "tt100").catch(() => {});
  assert.deepEqual(changes, []);
});

test("a film: the whole film leaves the Simkl library", async () => {
  films = { tt9: "completed" };
  await untick("tt9", "movie");
  assert.deepEqual(changes, [
    { path: "/sync/history/remove", body: { movies: [{ ids: { imdb: "tt9" } }] } },
  ]);
});

test("a film that is only planned on Simkl: nothing is sent", async () => {
  films = { tt9: "plantowatch" };
  await untick("tt9", "movie");
  assert.deepEqual(changes, []);
});

test("a paused place in the show stays on Simkl", async () => {
  shows = { tt100: { 1: [1] } };
  paused = [
    {
      id: 7,
      progress: 40,
      paused_at: at,
      type: "episode",
      show: { title: "Show", ids: { imdb: "tt100" } },
      episode: { season: 1, number: 2, title: "Two" },
    },
  ];
  setWatchedFlagAcknowledged("tt100", true);
  await untick("tt100", "series");
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual(
    changes.map((change) => change.path),
    ["/sync/history/remove"],
  );
});
