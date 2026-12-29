import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  },
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), { location: new URL("http://localhost/") }),
});

const sent: number[] = [];
let duringSend = () => {};
Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  value: async (_url: string, init: { body: string }) => {
    const { variables } = JSON.parse(init.body);
    sent.push(variables.mediaId);
    duringSend();
    const entry = { id: 1, status: variables.status, progress: 0, progressVolumes: 0 };
    return new Response(JSON.stringify({ data: { SaveMediaListEntry: entry } }), {
      headers: { "content-type": "application/json" },
    });
  },
});

const tracking = await import("../src/lib/ebook/tracking");
const session = await import("../src/lib/anilist/session");

const use = (activeId: string, ids = ["sam", "kim"]) => {
  items.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: ids.map((id, i) => ({ id, isPrimary: i === 0 })) }),
  );
  session.resetForProfile();
};
const signIn = () =>
  session.setSession({
    accessToken: "made-up",
    createdAt: Date.now(),
    expiresAt: Date.now() + 1e9,
    userId: 7,
    userName: "someone",
  } as never);
const book = (n: number) => ({ id: `anilist:${n}`, anilistId: n }) as never;

beforeEach(() => {
  items.clear();
  sent.length = 0;
  duringSend = () => {};
});

test("a book one person marked as read is not sent to another person's AniList", async () => {
  use("sam");
  session.setSession(null);
  await tracking.saveEBookTracking(book(5), { status: "COMPLETED" });
  use("kim");
  signIn();
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, []);
  assert.equal(tracking.getEBookTracking("anilist:5").status, "PLANNING");
  use("sam");
  assert.equal(tracking.getEBookTracking("anilist:5").status, "COMPLETED");
  signIn();
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, [5]);
  assert.equal(tracking.getEBookTracking("anilist:5").sync, "synced");
});

test("switching while marks are being sent stops the rest and keeps the answer apart", async () => {
  use("sam");
  session.setSession(null);
  await tracking.saveEBookTracking(book(5), { status: "COMPLETED" });
  await tracking.saveEBookTracking(book(6), { status: "COMPLETED" });
  signIn();
  duringSend = () => use("kim");
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, [5]);
  assert.equal(tracking.getEBookTracking("anilist:5").status, "PLANNING");
});

const old = {
  "anilist:5": { status: "COMPLETED", progress: 3, progressVolumes: 0, sync: "pending" },
};

test("marks from before go to the main profile, once, and are not sent for someone else", async () => {
  items.set("harbor.ebook.tracking.v1", JSON.stringify(old));
  use("kim");
  signIn();
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, []);
  assert.equal(tracking.getEBookTracking("anilist:5").status, "PLANNING");
  use("sam");
  signIn();
  assert.equal(tracking.getEBookTracking("anilist:5").status, "COMPLETED");
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, []);
  assert.equal(items.has("harbor.ebook.tracking.v1"), false);
});

test("with one person here the waiting marks from before are still sent", async () => {
  items.set("harbor.novel.tracking.v1", JSON.stringify(old));
  use("sam", ["sam"]);
  signIn();
  await tracking.flushPendingEBookTracking();
  assert.deepEqual(sent, [5]);
});
