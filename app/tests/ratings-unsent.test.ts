import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// BUG 372: a changed rating that couldn't be sent was undone by the older one on the server.
// BUG 343: a rating taken off on one device was posted again by the other.
type Row = Record<string, unknown> & { itemKey: string; score: number };
let server: Record<string, Row> = {};
let sent: string[] = [];
let answer: (url: string) => Response | Promise<Response> | null = () => null;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const other = answer(url);
  if (other) return other;
  if (url.endsWith("/social/ratings/me")) return Response.json({ ratings: Object.values(server) });
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (url.endsWith("/social/ratings/delete")) {
    delete server[body.itemKey];
    return Response.json({});
  }
  if (url.endsWith("/social/ratings/bulk")) {
    const failed = body.items.filter((i: Row) => i.itemKey === "bad");
    for (const item of body.items)
      if (item.itemKey !== "bad") server[item.itemKey] = { ...item, at: new Date().toISOString() };
    return Response.json({ written: body.items.length - failed.length, failed });
  }
  sent.push(`${body.itemKey}:${body.score}`);
  server[body.itemKey] = { ...body, at: new Date().toISOString() };
  return Response.json(server[body.itemKey]);
}) as typeof fetch;

const auth = await import("../src/lib/theme-auth");
const { rate, unrate } = await import("../src/lib/ratings/actions");
const { importRatingsBulk } = await import("../src/lib/ratings/import/bulk");
const store = await import("../src/lib/ratings/store");
const { syncRatings } = await import("../src/lib/social/use-ratings-sync");

const film = (itemKey: string) => ({ itemKey, mediaType: "movie" as const, title: itemKey });
async function run<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const end = job.finally(() => (done = true));
  end.catch(() => {});
  while (!done) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(6000);
  }
  return end;
}
const start = () => run(syncRatings(() => false));
const fails = (status: number) => (url: string) =>
  url.endsWith("/me") ? null : new Response("{}", { status });
const score = (id: string) => store.getRating(id)?.score ?? null;

test.beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  localStorage.clear();
  server = {};
  sent = [];
  answer = () => null;
  auth.reloadSession(true);
  auth.applyAuthResult({ token: "token", user: { id: "me", username: "me", handle: "me" } });
});
test.afterEach(() => mock.timers.reset());

test("a changed rating that couldn't be sent stays, and goes at the next start", async () => {
  await rate(film("tt1"), 6);
  answer = fails(503);
  await run(rate(film("tt1"), 9, { review: "Better now" }).catch(() => {}));
  await start();
  assert.equal(score("tt1"), 9, "still nothing gets through");
  answer = () => null;
  sent = [];
  await start();
  assert.equal(store.getRating("tt1")?.review, "Better now");
  assert.equal(server.tt1.score, 9);
  assert.equal(server.tt1.review, "Better now");
  await start();
  assert.deepEqual(sent, ["tt1:9"], "once");
});

test("a later one from another device wins from what waits here", async () => {
  await rate(film("tt1"), 6);
  answer = fails(503);
  await run(rate(film("tt1"), 9).catch(() => {}));
  answer = () => null;
  server.tt1 = { ...server.tt1, score: 3, at: new Date(Date.now() + 60_000).toISOString() };
  sent = [];
  await start();
  assert.equal(score("tt1"), 3);
  assert.deepEqual(sent, []);
});

test("what the server refuses for good is not tried at every start", async () => {
  await rate(film("tt1"), 6);
  answer = fails(503);
  await run(rate(film("tt1"), 9).catch(() => {}));
  answer = fails(422);
  await start();
  answer = () => null;
  sent = [];
  await start();
  assert.deepEqual(sent, []);
  assert.equal(score("tt1"), 6);
});

test("rated or taken off while the list is on its way: the older list changes nothing", async () => {
  await rate(film("tt1"), 6);
  await rate(film("tt2"), 5);
  const old = structuredClone(Object.values(server));
  let give = (_: Response) => {};
  answer = (url) => (url.endsWith("/me") ? new Promise<Response>((r) => (give = r)) : null);
  const running = syncRatings(() => false);
  await new Promise((r) => setImmediate(r));
  await rate(film("tt1"), 9);
  await unrate("tt2");
  give(Response.json({ ratings: old }));
  await run(running);
  assert.equal(score("tt1"), 9);
  assert.equal(score("tt2"), null);
  assert.equal(server.tt2, undefined);
});

test("imported ratings that didn't get through win from the older ones, the others don't wait", async () => {
  await rate(film("tt1"), 6);
  await run(
    importRatingsBulk(
      [
        { ...film("tt2"), score: 4 },
        { ...film("bad"), score: 4 },
      ],
      () => {},
    ),
  );
  assert.equal(store.getRating("tt2")?.unsent, undefined);
  assert.equal(store.getRating("bad")?.unsent, true);
  answer = fails(503);
  await run(importRatingsBulk([{ ...film("tt1"), score: 8 }], () => {}));
  answer = () => null;
  await start();
  assert.equal(score("tt1"), 8);
  assert.equal(server.tt1.score, 8);
});

test("an import that didn't get through wins when the server's clock runs ahead", async () => {
  await rate(film("tt1"), 6);
  const ahead = Date.now() + 3_600_000;
  server.tt1.at = new Date(ahead).toISOString();
  await start();
  assert.equal(store.getRating("tt1")?.updatedAt, ahead);
  answer = fails(503);
  await run(
    importRatingsBulk(
      [film("tt1"), film("tt2")].map((f) => ({ ...f, score: 8 })),
      () => {},
    ),
  );
  assert.ok(store.getRating("tt2")!.updatedAt < ahead, "only the one it replaces");
  answer = () => null;
  await start();
  assert.equal(score("tt1"), 8);
  assert.equal(server.tt1.score, 8);
  // One that gets through at once counts as sent.
  await run(importRatingsBulk([{ ...film("tt1"), score: 9 }], () => {}));
  assert.equal(store.getRating("tt1")?.unsent, undefined);
  assert.equal(server.tt1.score, 9);
});

test("taken off on another device: it isn't posted again from here", async () => {
  await rate(film("tt1"), 6, { review: "Mine" });
  server.tt2 = { ...film("tt2"), score: 7, at: "2026-01-01T00:00:00Z" };
  await start();
  server = {};
  sent = [];
  await start();
  await start();
  assert.deepEqual(sent, []);
  assert.deepEqual(Object.keys(server), []);
});

test("rated again here afterwards it goes, and a new one always does", async () => {
  await rate(film("tt1"), 6);
  server = {};
  await start();
  await rate(film("tt1"), 8);
  assert.equal(server.tt1.score, 8);
  answer = fails(503);
  await run(rate(film("tt3"), 5).catch(() => {}));
  answer = () => null;
  await start();
  assert.equal(server.tt3.score, 5);
});

test("an answer without a list is not an empty list", async () => {
  await rate(film("tt1"), 6);
  answer = (url) => (url.endsWith("/me") ? Response.json({}) : null);
  sent = [];
  await start().catch(() => {});
  assert.deepEqual(sent, []);
  assert.equal(score("tt1"), 6);
});
