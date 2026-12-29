import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// BUG 320: profiles with shared settings share one list of ratings. What one person rated must
// never be published under the community account of another.
type Sent = { who: string; itemKey: string; review: string };
const server: Record<string, Record<string, Record<string, unknown>>> = { "id-a": {}, "id-b": {} };
let sent: Sent[] = [];
let onSend = () => {};
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const auth = new Headers(init?.headers).get("authorization") ?? "";
  const who = auth.replace("Bearer token-", "");
  const mine = server[who];
  if (!mine) throw new TypeError("no network");
  if (url.endsWith("/social/ratings/me")) return Response.json({ ratings: Object.values(mine) });
  if (url.endsWith("/social/ratings")) {
    const body = JSON.parse(String(init?.body));
    sent.push({ who, itemKey: body.itemKey, review: body.review });
    mine[body.itemKey] = { ...body, at: new Date().toISOString() };
    const reply = Response.json(mine[body.itemKey]);
    onSend();
    return reply;
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

const auth = await import("../src/lib/theme-auth");
const { rate } = await import("../src/lib/ratings/actions");
const store = await import("../src/lib/ratings/store");
const { syncRatings } = await import("../src/lib/social/use-ratings-sync");

const signIn = (id: "id-a" | "id-b") =>
  auth.applyAuthResult({ token: `token-${id}`, user: { id, username: id, handle: id } });
/** Opens a profile. Both use the same settings, so also the same list. */
const open = (activeId: string) => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
  auth.reloadSession(true);
};
const film = (itemKey: string) => ({ itemKey, mediaType: "movie" as const, title: itemKey });
async function sync() {
  let done = false;
  const run = syncRatings(() => false).finally(() => (done = true));
  while (!done) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(1100);
  }
  await run;
}
const sentBy = (who: string) => sent.filter((s) => s.who === who).map((s) => s.itemKey);

test.beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  localStorage.clear();
  server["id-a"] = {};
  server["id-b"] = {};
  sent = [];
  onSend = () => {};
  open("p1");
});
test.afterEach(() => mock.timers.reset());

test("what one person rated is not published by the next profile's account", async () => {
  signIn("id-a");
  await rate(film("tt1"), 9, { review: "private to A" });
  open("p2");
  signIn("id-b");
  await rate(film("tt2"), 4);
  await sync();
  assert.deepEqual(sentBy("id-b"), ["tt2"]);
  open("p1");
  await sync();
  assert.deepEqual(sentBy("id-a"), ["tt1"]);
});

test("nor after signing out and in as somebody else in the same profile", async () => {
  signIn("id-a");
  await rate(film("tt1"), 9, { review: "private to A" });
  signIn("id-b");
  await sync();
  assert.deepEqual(sentBy("id-b"), []);
});

test("a rating from before this version, of which nobody knows whose it is, stays here", async () => {
  store.setRatingLocal({ ...film("tt1"), score: 9, review: "A's", updatedAt: 5 });
  signIn("id-b");
  await sync();
  assert.deepEqual(sent, []);
  assert.equal(store.getRating("tt1")?.score, 9);
});

test("rated while signed out and offline, then signed in: it is published once, by that profile only", async () => {
  await rate(film("tt1"), 7, { review: "mine" }).catch(() => {});
  assert.equal(store.getRating("tt1")?.score ?? null, 7);
  open("p2");
  signIn("id-b");
  await sync();
  assert.deepEqual(sentBy("id-b"), []);
  open("p1");
  signIn("id-a");
  await sync();
  await sync();
  assert.deepEqual(sent, [{ who: "id-a", itemKey: "tt1", review: "mine" }]);
  signIn("id-b");
  await sync();
  assert.deepEqual(sentBy("id-b"), [], "now it is A's, also in this profile");
});

test("changing profile on the way stops the rest, and the new one gets its own list", async () => {
  server["id-b"].tt9 = { ...film("tt9"), score: 3, at: "2026-01-01T00:00:00Z" };
  for (const id of ["tt1", "tt2", "tt3"])
    store.setRatingLocal({ ...film(id), score: 8, updatedAt: 5, by: "id-a" });
  open("p2");
  signIn("id-b");
  open("p1");
  signIn("id-a");
  onSend = () => open("p2");
  await sync();
  assert.equal(sentBy("id-a").length, 1);
  assert.deepEqual(sentBy("id-b"), []);
  assert.equal(store.getRating("tt9")?.by, "id-b");
});
