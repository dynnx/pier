import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { setManualWatched } from "../src/lib/manual-watched";
import { markMetaWatched } from "../src/lib/mark-watched";
import { getSession, setSession } from "../src/lib/trakt/session";

// BUG 452: a whole show went to Trakt one episode at a time. What Trakt already had got a second
// play, and what didn't get through was forgotten.
const ID = "tt0903747";
const session = (username: string, accessToken = "a") => ({
  accessToken,
  refreshToken: "r",
  createdAt: Math.floor(Date.now() / 1000),
  expiresIn: 7_776_000,
  username,
});
const show = {
  id: ID,
  type: "series",
  name: "Show",
  videos: Array.from({ length: 6 }, (_, i) => ({
    id: `${ID}:${1 + Math.floor(i / 3)}:${1 + (i % 3)}`,
    season: 1 + Math.floor(i / 3),
    episode: 1 + (i % 3),
    released: "2020-01-01T00:00:00Z",
  })),
} as unknown as Parameters<typeof markMetaWatched>[0];

let has: string[] = [];
let posts: string[][] = [];
let onPost: () => Response | null = () => null;
globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (url.pathname === "/sync/watched/shows") {
    if (url.searchParams.get("page") !== "1" || has.length === 0) return Response.json([]);
    const seasons = [1, 2].map((number) => ({
      number,
      episodes: has
        .filter((key) => key.startsWith(`${number}:`))
        .map((key) => ({ number: Number(key.split(":")[1]), plays: 1 })),
    }));
    return Response.json([{ show: { ids: { imdb: ID } }, plays: 1, seasons }]);
  }
  if (url.pathname === "/sync/history" && init.method === "POST") {
    const own = onPost();
    if (own) return own;
    const body = JSON.parse(String(init.body));
    const keys = body.shows.flatMap((s: any) =>
      s.seasons.flatMap((x: any) => x.episodes.map((e: any) => `${x.number}:${e.number}`)),
    );
    posts.push(keys);
    has.push(...keys);
    return Response.json({ added: { episodes: keys.length } });
  }
  throw new TypeError("no network");
}) as typeof fetch;

const settled = async () => {
  for (let i = 0; i < 60; i++) await new Promise((done) => setTimeout(done, 1));
};
const mark = async () => {
  await markMetaWatched(show, ID);
  await settled();
};
const later = async () => {
  const { flushWaitingShows } = await import("../src/lib/trakt/whole-show");
  await flushWaitingShows();
};

test.beforeEach(() => {
  localStorage.clear();
  has = [];
  posts = [];
  onPost = () => null;
  setSession(null);
  setSession(session("anna"));
});

test("one request, with only the episodes Trakt lacks", async () => {
  has = ["1:1", "1:2"];
  await mark();
  assert.deepEqual(posts, [["1:3", "2:1", "2:2", "2:3"]]);
});

test("a sign-in renewed on the way doesn't stop it", async () => {
  onPost = () => {
    setSession(session("anna", "renewed"));
    onPost = () => null;
    return Response.json({}, { status: 503 });
  };
  await mark();
  await later();
  assert.deepEqual([...has].sort(), ["1:1", "1:2", "1:3", "2:1", "2:2", "2:3"]);
});

test("what could not be sent goes later, once, without what was unticked meanwhile", async () => {
  onPost = () => {
    throw new TypeError("no network");
  };
  await mark();
  assert.deepEqual(posts, []);
  setManualWatched(ID, 2, 3, false);
  onPost = () => null;
  await later();
  await later();
  assert.deepEqual(posts, [["1:1", "1:2", "1:3", "2:1", "2:2"]]);
});

test("it never goes to another account", async () => {
  onPost = () => {
    throw new TypeError("no network");
  };
  await mark();
  onPost = () => null;
  setSession(session("ben"));
  await later();
  assert.deepEqual(posts, []);
  setSession(session("anna"));
  assert.equal(getSession()?.username, "anna");
  await later();
  assert.equal(posts.length, 1);
});
