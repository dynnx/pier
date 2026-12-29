import assert from "node:assert/strict";
import { test } from "node:test";

// What the browser gives the app; Subling's own store is the real one, on top of it.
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
items.set(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "sam", profiles: [{ id: "sam", isPrimary: true }] }),
);

const host = await import("@/lib/subling/host");
const account = await import("@/lib/subling/account");
const { vaultLines } = await import("@/lib/tv-link/vault-lines");
const { emptyBook, look, merge } = await import("@/lib/tv-link/sync");

const KEY = "key|subling";
const lines = vaultLines({
  ready: () => true,
  subling: { get: account.sharedSublingSignIn, set: account.adoptSharedSubling },
} as never).filter((line) => line.key === KEY);

/** Lets the app read Subling's store, as it does once Subling is up. */
async function wake(): Promise<void> {
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
  for (let i = 0; i < 200 && !account.sharedSublingSignIn(); i++) {
    account.adoptSharedSubling({ token: "not-taken-one-is-held" });
    await new Promise((done) => setImmediate(done));
  }
  assert.ok(account.sharedSublingSignIn(), "signed in");
}

test("starting the app again does not make an unchanged Subling sign-in the newest", async () => {
  host.installSublingHost();
  await host.setSublingValues({ syncConfig: { token: "mine", login: "sam" } });
  let stop = account.followPierAccount(true);
  await wake();
  const book = emptyBook();
  look(book, lines, 1000);
  const first = book.items[KEY].at;

  // Closed and opened: until Subling's store is read, the app knows of no sign-in.
  stop();
  look(book, lines, 5000);
  stop = account.followPierAccount(true);
  await wake();
  look(book, lines, 6000);
  stop();

  assert.equal(book.items[KEY].at, first, "keeps its time");
  const newer = { [KEY]: { at: 3000, v: { token: "newer", login: "sam" } } };
  assert.ok(merge(book, lines, newer, 7000).length, "a newer one from elsewhere is taken");
});
