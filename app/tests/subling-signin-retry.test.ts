import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
Object.assign(globalThis, {
  document: { documentElement: {} },
  MutationObserver: class {
    observe() {}
  },
});
const open = (activeId: string) => {
  const profiles = ["sam", "kim"].map((id, i) => ({ id, isPrimary: i === 0 }));
  items.set("harbor.profiles.v1", JSON.stringify({ activeId, profiles }));
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
};
open("sam");

const host = await import("../src/lib/subling/host");
const account = await import("../src/lib/subling/account");

/** Subling's background page. What it says is what bg/sync.js says of GitHub. */
let answer: object | null = null;
const given: string[] = [];
const engine = {
  location: { reload: () => ready() },
  document: {},
  SL: {
    sync: {
      link: async ({ token }: { token: string }) => {
        given.push(token);
        if (answer) throw Object.assign(new Error("no"), answer);
        await host.setSublingValues({ syncConfig: { token, login: "sam" }, syncState: {} });
      },
    },
  },
};
type Bridge = { request(kind: string, frame: object, body: string): Promise<unknown> };
const ready = () =>
  void (window as unknown as { __sublingHost: Bridge }).__sublingHost.request(
    "engine",
    engine,
    '{"op":"engine.ready"}',
  );
host.installSublingHost();
mock.method(console, "warn", () => {});
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

const settled = async () => {
  for (let i = 0; i < 60; i++) await new Promise((done) => setImmediate(done));
};
const minutes = async (count: number) => {
  mock.timers.tick(count * 60_000);
  await settled();
};
const OFFLINE = { offline: true };
let stop = () => {};

beforeEach(async () => {
  stop();
  open("sam");
  answer = null;
  ready();
  await host.setSublingValues({ syncConfig: {}, syncState: {} });
  stop = account.followPierAccount(false, { shown: false });
  await settled();
  given.length = 0;
});

test("without internet a shared sign-in is tried again, with growing pauses", async () => {
  answer = OFFLINE;
  account.adoptSharedSubling({ token: "one", login: "sam" });
  await settled();
  assert.equal(given.length, 1);
  // Sync hands the same one over again and again; that does not shorten the pause.
  account.adoptSharedSubling({ token: "one", login: "sam" });
  await settled();
  assert.equal(given.length, 1);
  for (const [pause, count] of [
    [1, 2],
    [5, 3],
    [15, 4],
    [60, 5],
    [60, 6],
  ]) {
    await minutes(pause - 0.5);
    assert.equal(given.length, count - 1, `not before ${pause} minutes`);
    await minutes(0.5);
    assert.equal(given.length, count, `after ${pause} minutes`);
  }
  answer = null;
  await minutes(60);
  assert.deepEqual(account.sharedSublingSignIn(), { token: "one", login: "sam" });
  await minutes(600);
  assert.equal(given.length, 7, "signed in, so no more tries");
});

for (const [name, refusal] of [
  ["a sign-in that ended", { status: 401, badToken: true }],
  ["no right to the words", { status: 403, noPermission: true }],
] as const)
  test(`${name} is a clear no: never tried again`, async () => {
    answer = refusal;
    account.adoptSharedSubling({ token: refusal.status + "x", login: "sam" });
    await settled();
    await minutes(600);
    account.adoptSharedSubling({ token: refusal.status + "x", login: "sam" });
    await settled();
    assert.equal(given.length, 1);
  });

test("a clear no after a lost connection ends the tries too", async () => {
  answer = OFFLINE;
  account.adoptSharedSubling({ token: "two", login: "sam" });
  await settled();
  answer = { status: 401, badToken: true };
  await minutes(1);
  await minutes(600);
  assert.equal(given.length, 2);
});

test("GitHub's own waiting time is kept", async () => {
  answer = { status: 429, rateLimited: true, retryAfter: 30 * 60_000 };
  account.adoptSharedSubling({ token: "three", login: "sam" });
  await settled();
  await minutes(29);
  assert.equal(given.length, 1);
  await minutes(1);
  assert.equal(given.length, 2);
});

test("a newer sign-in is tried at once and the older one is forgotten", async () => {
  answer = OFFLINE;
  account.adoptSharedSubling({ token: "old", login: "sam" });
  await settled();
  answer = null;
  account.adoptSharedSubling({ token: "new", login: "sam" });
  await settled();
  await minutes(600);
  assert.deepEqual(given, ["old", "new"]);
});

test("turned off, or stopped, while it waits: no more tries", async () => {
  answer = OFFLINE;
  account.adoptSharedSubling({ token: "four", login: "sam" });
  await settled();
  await account.leaveSubling();
  await minutes(600);
  assert.equal(given.length, 1);

  await host.setSublingValues({ syncConfig: {}, syncState: {} });
  account.adoptSharedSubling({ token: "five", login: "sam" });
  await settled();
  stop();
  await minutes(600);
  assert.equal(given.length, 2);
  await account.leaveSubling();
});

test("it waits for its own profile", async () => {
  answer = OFFLINE;
  account.adoptSharedSubling({ token: "six", login: "sam" });
  await settled();
  answer = null;
  open("kim");
  await settled();
  await minutes(600);
  assert.equal(given.length, 1, "not for the other profile");
  open("sam");
  await settled();
  assert.deepEqual(given, ["six", "six"]);
});
