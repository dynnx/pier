import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import * as mappings from "../src/lib/publicmetadb/mappings";
import {
  flushPendingResumes,
  listPendingResumes,
  recordPendingResume,
} from "../src/lib/publicmetadb/pending-sync";
import * as scrobble from "../src/lib/publicmetadb/scrobble";
import { setSession } from "../src/lib/publicmetadb/session";
import type { PmdbTarget } from "../src/lib/publicmetadb/types";

// BUG 440: a place that waited was sent over a newer one from another device.
// BUG 442: one place the service can't accept held up all the others.
const MIN = 60_000;
const NOW = Date.now();
const iso = (at: number) => new Date(at).toISOString();
const film = (tmdb_id: number): PmdbTarget => ({ tmdb_id, media_type: "movie" });
type Row = Record<string, unknown>;

let resume: Row[] = [];
let watched: Row[] = [];
let answer: (path: string, method: string, body: Row) => Response | undefined;
let sent: Row[] = [];
let deleted: string[] = [];
const json = (data: unknown, status = 200) => Response.json(data, { status });
const list = (items: Row[]) => json({ items, totalPages: 1 });
globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const path = new URL(String(input)).pathname.replace("/api/external", "");
  const method = init.method ?? "GET";
  const body = init.body ? (JSON.parse(String(init.body)) as Row) : {};
  const own = answer(path, method, body);
  if (own) return own;
  if (method === "DELETE") {
    deleted.push(path.split("/").pop()!);
    return new Response(null, { status: 204 });
  }
  if (method === "POST") {
    sent.push({ path, ...body });
    return json({ action: "saved" });
  }
  return path === "/resume" ? list(resume) : path === "/watched" ? list(watched) : json({}, 404);
}) as typeof fetch;

const flush = () =>
  flushPendingResumes({
    hasSession: () => true,
    save: scrobble.syncPmdbPlayback,
    superseded: scrobble.pmdbSuperseded,
  });
const sentIds = () => sent.map((row) => row.tmdb_id ?? row.id_value);

test.beforeEach(() => {
  localStorage.clear();
  mappings.clearPmdbMappingsCache();
  setSession({ apiKey: "pm-testkey", validatedAt: NOW });
  resume = [];
  watched = [];
  sent = [];
  deleted = [];
  answer = () => undefined;
});

test("a place that another device has passed since is dropped, and never sent", async () => {
  recordPendingResume(film(1), 30 * MIN, 120 * MIN, NOW - 900 * MIN);
  resume = [{ id: "b", tmdb_id: 1, media_type: "movie", updated: iso(NOW - 100 * MIN) }];
  await flush();
  assert.deepEqual(sent, []);
  assert.deepEqual(deleted, []);
  assert.equal(listPendingResumes().length, 0);
});

test("so is the place of a film that was finished elsewhere since", async () => {
  recordPendingResume(film(1), 30 * MIN, 120 * MIN, NOW - 900 * MIN);
  watched = [{ id: "w", tmdb_id: 1, media_type: "movie", watched_at: iso(NOW - 100 * MIN) }];
  await flush();
  assert.deepEqual(sent, []);
  assert.equal(listPendingResumes().length, 0);
});

test("a place later than what the service has is sent, also of another episode", async () => {
  const episode = (n: number) =>
    ({ tmdb_id: 7, media_type: "tv", season: 1, episode: n }) as PmdbTarget;
  recordPendingResume(episode(2), 30 * MIN, 60 * MIN, NOW - 10 * MIN);
  recordPendingResume(film(1), 30 * MIN, 120 * MIN, NOW - 10 * MIN);
  resume = [
    { id: "a", ...film(1), updated: iso(NOW - 900 * MIN) },
    { id: "b", ...episode(3), updated: iso(NOW) },
  ];
  watched = [{ id: "w", ...film(1), watched_at: iso(NOW - 900 * MIN) }];
  await flush();
  assert.deepEqual(sentIds(), [1, 7]);
});

test("when the service's places can't be read, nothing is sent and nothing is lost", async () => {
  recordPendingResume(film(1), 30 * MIN, 120 * MIN, NOW - 900 * MIN);
  answer = (path, method) => (method === "GET" && path === "/resume" ? json({}, 400) : undefined);
  await flush();
  assert.deepEqual(sent, []);
  assert.equal(listPendingResumes().length, 1);
});

test("a finished film that waited is still marked, and a later start elsewhere stays", async () => {
  const at = NOW - 900 * MIN;
  recordPendingResume(film(1), 119 * MIN, 120 * MIN, at, { watchedAt: iso(at) });
  resume = [{ id: "again", ...film(1), updated: iso(NOW - 100 * MIN) }];
  await flush();
  assert.deepEqual(
    sent.map((row) => [row.path, row.watched_at]),
    [["/watched", iso(at)]],
  );
  assert.deepEqual(deleted, []);
  assert.equal(listPendingResumes().length, 0);
});

test("a place the service refuses is skipped; the older ones still go", async () => {
  recordPendingResume(film(1), 30 * MIN, 60 * MIN, NOW - 30 * MIN);
  const unknown: PmdbTarget = { id_type: "imdb", id_value: "tt404", media_type: "movie" };
  recordPendingResume(unknown, 59 * MIN, 60 * MIN, NOW - 20 * MIN, { watchedAt: iso(NOW) });
  recordPendingResume(film(3), 30 * MIN, 60 * MIN, NOW - 10 * MIN);
  answer = (path, method, body) =>
    method === "POST" && body.tmdb_id === 3 ? json({}, 422) : undefined;
  const out = await flush();
  assert.deepEqual(sentIds(), [1]);
  assert.deepEqual(out, { flushed: 1, remaining: 2 });
});

test("no permission or no network still stops the round", async () => {
  recordPendingResume(film(1), 30 * MIN, 60 * MIN, NOW - 30 * MIN);
  recordPendingResume(film(2), 30 * MIN, 60 * MIN, NOW - 10 * MIN);
  let tries = 0;
  for (const fail of [
    () => json({}, 403),
    () => {
      throw new TypeError("offline");
    },
  ]) {
    tries = 0;
    answer = (_path, method) => (method === "POST" ? (tries++, fail()) : undefined);
    await flush();
    assert.equal(tries, 1);
    assert.equal(listPendingResumes().length, 2);
  }
});

test("a title that can't be looked up waits by itself; the others go", async () => {
  recordPendingResume(film(1), 30 * MIN, 60 * MIN, NOW - 30 * MIN);
  const odd: PmdbTarget = { id_type: "imdb", id_value: "tt400", media_type: "movie" };
  recordPendingResume(odd, 30 * MIN, 60 * MIN, NOW - 20 * MIN);
  recordPendingResume(film(3), 30 * MIN, 60 * MIN, NOW - 10 * MIN);
  answer = (path) => (path === "/mappings/lookup" ? json({}, 400) : undefined);
  assert.deepEqual(await flush(), { flushed: 2, remaining: 1 });
  assert.deepEqual(sentIds(), [3, 1]);
  assert.equal(listPendingResumes()[0].target.id_value, "tt400");
});

test("a clock that is a few minutes slow doesn't make one's own newest place old", async () => {
  recordPendingResume(film(1), 40 * MIN, 120 * MIN, NOW - 4 * MIN);
  resume = [{ id: "mine", ...film(1), updated: iso(NOW - 1 * MIN) }];
  await flush();
  assert.deepEqual(sentIds(), [1]);
});
