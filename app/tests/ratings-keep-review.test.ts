import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

// BUG 327: a score given in Big Picture, or an import without reviews, deleted the review.
type Sent = { itemKey: string; score: number; review?: string; spoiler?: boolean; bulk?: boolean };
let sent: Sent[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.endsWith("/ratings/me")) return Response.json({ ratings: [] });
  const body = JSON.parse(String(init?.body ?? "{}"));
  if (url.endsWith("/social/ratings/bulk")) {
    for (const item of body.items) sent.push({ ...item, bulk: true });
    return Response.json({ written: body.items.length, failed: [] });
  }
  sent.push(body);
  return Response.json({ ...body, at: new Date().toISOString() });
}) as typeof fetch;

const auth = await import("../src/lib/theme-auth");
const { rate } = await import("../src/lib/ratings/actions");
const { importRatingsBulk } = await import("../src/lib/ratings/import/bulk");
const store = await import("../src/lib/ratings/store");

const signIn = (id: string) =>
  auth.applyAuthResult({ token: `token-${id}`, user: { id, username: id, handle: id } });
const film = (itemKey: string) => ({ itemKey, mediaType: "movie" as const, title: itemKey });
const held = (id: string) => {
  const { score, review, spoiler } = store.getRating(id) ?? {};
  return { score, review, spoiler };
};

test.beforeEach(() => {
  localStorage.clear();
  sent = [];
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
  auth.reloadSession(true);
  signIn("id-a");
});

test("another score alone keeps the review and its spoiler mark, here and on the server", async () => {
  await rate(film("tt1"), 6, { review: "He was dead", spoiler: true });
  await rate(film("tt1"), 9);
  assert.deepEqual(held("tt1"), { score: 9, review: "He was dead", spoiler: true });
  assert.equal(sent[1].review, "He was dead");
  assert.equal(sent[1].spoiler, true);
});

test("a review emptied on purpose goes", async () => {
  await rate(film("tt1"), 6, { review: "He was dead", spoiler: true });
  await rate(film("tt1"), 6, { review: "", spoiler: false });
  assert.deepEqual(held("tt1"), { score: 6, review: undefined, spoiler: undefined });
  assert.equal(sent[1].review, "");
});

test("somebody else's review is never taken over by who rates now", async () => {
  await rate(film("tt1"), 6, { review: "A's" });
  signIn("id-b");
  await rate(film("tt1"), 9);
  await importRatingsBulk([{ ...film("tt1"), score: 5 }], () => {});
  assert.deepEqual(held("tt1"), { score: 5, review: undefined, spoiler: undefined });
  assert.deepEqual(
    sent.slice(1).map((s) => s.review || ""),
    ["", ""],
  );
});

test("an import without reviews keeps those written here", async () => {
  await rate(film("tt1"), 6, { review: "Good" });
  await rate(film("tt2"), 6, { review: "He was dead", spoiler: true });
  await rate(film("tt3"), 6, { review: "Old words" });
  sent = [];
  const done = await importRatingsBulk(
    [
      { ...film("tt1"), score: 8 },
      { ...film("tt2"), score: 8 },
      { ...film("tt3"), score: 8, review: "Imported words" },
      { ...film("tt4"), score: 8 },
    ],
    () => {},
  );
  assert.deepEqual(done, { written: 4, failed: 0 });
  assert.deepEqual(held("tt1"), { score: 8, review: "Good", spoiler: undefined });
  assert.deepEqual(held("tt2"), { score: 8, review: "He was dead", spoiler: true });
  assert.deepEqual(held("tt3"), { score: 8, review: "Imported words", spoiler: undefined });
  const of = (id: string) => sent.filter((s) => s.itemKey === id);
  assert.equal(of("tt1")[0].review, "Good");
  assert.equal(of("tt2").length, 1);
  assert.deepEqual([of("tt2")[0].bulk, of("tt2")[0].spoiler], [undefined, true]);
});

test("a review from before ratings had a name stays here and goes out under nobody's account", async () => {
  const old = { ...film("tt1"), score: 9, review: "Whose?", spoiler: true, updatedAt: 5 } as const;
  store.setRatingLocal(old);
  store.setRatingLocal({ ...old, itemKey: "tt2" });
  await rate(film("tt1"), 6);
  await importRatingsBulk([{ ...film("tt2"), score: 7 }], () => {});
  store.mergeServerRatings([{ ...film("tt1"), score: 6, updatedAt: Date.now() + 9, by: "id-a" }]);
  await rate(film("tt1"), 8);
  assert.deepEqual(held("tt1"), { score: 8, review: "Whose?", spoiler: true });
  assert.deepEqual(held("tt2"), { score: 7, review: "Whose?", spoiler: true });
  assert.ok(!sent.some((s) => s.review));
});

test("a score that waited takes the server's own review along, not the old one from here", async () => {
  const old = { ...film("tt1"), score: 6, review: "Whose?", by: "id-a", unsent: true } as const;
  store.setRatingLocal({ ...old, oldReview: true, updatedAt: 50 });
  const there = { ...film("tt1"), score: 9, review: "Mine", updatedAt: 5, by: "id-a" };
  const { toSend } = store.mergeServerRatings([there]);
  assert.deepEqual(
    toSend.map((r) => [r.score, r.review, r.oldReview]),
    [[6, "Mine", undefined]],
  );
  assert.equal(held("tt1").review, "Mine");
});
