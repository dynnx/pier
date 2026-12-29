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
Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
Object.assign(globalThis, {
  document: { documentElement: {} },
  MutationObserver: class {
    observe() {}
  },
});

const { SublingStorage } = await import("../src/lib/subling/storage");
const { loadStorage, saveStorage } = await import("../src/lib/subling/native");
const owner = await import("../src/lib/subling/owner");
const session = await import("../src/lib/cloud/session");
const host = await import("../src/lib/subling/host");
const account = await import("../src/lib/subling/account");

const profiles = (activeId: string | null, ids = ["sam", "kim"]) => {
  items.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId, profiles: ids.map((id, i) => ({ id, isPrimary: i === 0 })) }),
  );
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
};
const user = (login: string) => ({ login, name: null, picture: null });
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Subling's background page, which answers to a sign-in like link.js. */
const engine = {
  location: {
    reload() {
      engine.document = {};
      ready();
    },
  },
  document: {},
  fails: false,
  given: [] as string[],
  names: {} as Record<string, string>,
  SL: {
    sync: {
      link: async ({ token }: { token: string }) => {
        engine.given.push(token);
        await settled();
        if (engine.fails) throw new Error("no internet");
        const login = engine.names[token];
        await host.setSublingValues({
          syncConfig: { token, login },
          syncState: { lastSync: 5 },
        });
        return { login };
      },
    },
  },
};
type Bridge = { request(kind: string, frame: object, body: string): Promise<unknown> };
const bridge = () => (window as unknown as { __sublingHost: Bridge }).__sublingHost;
const ready = () => void bridge().request("engine", engine, '{"op":"engine.ready"}');
host.installSublingHost();
let stop = () => {};

beforeEach(async () => {
  stop();
  session.signOutOfGitHub();
  items.delete("harbor.subling.link.v1");
  items.delete("harbor.account-provider");
  for (const key of items.keys())
    if (key.startsWith("harbor.github.subling-slots")) items.delete(key);
  for (const key of items.keys()) if (key.startsWith("harbor.subling.storage.")) items.delete(key);
  profiles("sam");
  await settled();
  await host.setSublingValues({ syncConfig: { off: true }, syncState: {} });
  engine.fails = false;
  engine.given = [];
  engine.names = { pier: "Sam", again: "sam", subling: "sam", other: "kim" };
  ready();
  stop = account.followPierAccount(true);
  await settled();
});

test("one sign-in turns on both", async () => {
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  assert.deepEqual(engine.given, ["pier"]);
  const now = account.sublingAccount();
  assert.equal(now.login, "Sam");
  assert.equal(now.working, false);
  assert.ok(account.sharedWithPier(now));
  assert.ok(owner.sublingOwned());
});

test("no internet: Pier is signed in, Subling is not, and it can be tried again", async () => {
  engine.fails = true;
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  assert.equal(account.sublingAccount().failed, true);
  assert.equal(account.sublingAccount().login, null);
  engine.fails = false;
  await account.joinSubling();
  assert.equal(account.sublingAccount().failed, false);
  assert.equal(account.sublingAccount().login, "Sam");
});

test("signing in again does not bring back words someone turned off", async () => {
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  await account.leaveSubling();
  session.signedIn(user("sam"), "again");
  await settled();
  await settled();
  assert.deepEqual(engine.given, ["pier"]);
  assert.equal(account.sublingAccount().login, null);
});

test("turned off while the sign-in is on its way stays off", async () => {
  session.signedIn(user("sam"), "pier");
  await new Promise((resolve) => setTimeout(resolve, 10));
  await account.signOutOfBoth();
  await settled();
  await settled();
  assert.equal(account.sublingAccount().login, null);
  assert.equal(session.cloudSession(), null);
});

test("both signed in with the same account join without a sign-in", async () => {
  await host.setSublingValues({ syncConfig: { token: "subling", login: "SAM" } });
  session.signedIn(user("sam"), "pier");
  await settled();
  assert.deepEqual(engine.given, []);
  assert.equal(account.sublingAccount().ask, false);
  assert.ok(owner.sublingOwned());
});

test("a sign-in GitHub turned down is replaced once", async () => {
  await host.setSublingValues({ syncConfig: { token: "subling", login: "sam" } });
  session.signedIn(user("sam"), "pier");
  await settled();
  engine.fails = true;
  await host.setSublingValues({ syncState: { signinAgain: true } });
  await settled();
  await settled();
  await host.setSublingValues({ syncState: { signinAgain: true, n: 2 } });
  await settled();
  assert.deepEqual(engine.given, ["pier"]);
});

test("two accounts: nothing changes until someone picks", async () => {
  await host.setSublingValues({ syncConfig: { token: "other", login: "kim" } });
  session.signedIn(user("sam"), "pier");
  await settled();
  assert.equal(account.sublingAccount().ask, true);
  assert.deepEqual(engine.given, []);
  assert.equal(owner.sublingOwned(), false);
  account.leaveApart();
  assert.equal(account.sublingAccount().ask, false);
  assert.equal(account.sublingAccount().login, "kim");
  assert.equal(session.cloudSession()?.login, "sam");
});

test("another profile does not get its words joined with this account", async () => {
  profiles("kim");
  session.signedIn(user("sam"), "pier");
  await settled();
  assert.deepEqual(engine.given, []);
  assert.equal(account.sublingAccount().mine, false);
});

test("from the sign-in on, every profile keeps its own words", async () => {
  await host.setSublingValues({ "w:fr": { pain: 1 } });
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  profiles("kim");
  await settled();
  const kim = await host.sublingValues(["w:fr", "syncConfig"]);
  assert.deepEqual(kim, { "w:fr": { pain: 1 } });
  await host.setSublingValues({ "w:fr": { pain: 1, chien: 1 } });
  profiles("sam");
  await settled();
  const sam = await host.sublingValues(["w:fr", "syncConfig"]);
  assert.deepEqual(sam["w:fr"], { pain: 1 });
  assert.deepEqual(sam.syncConfig, { token: "pier", login: "Sam" });
  profiles("kim");
  await settled();
  assert.deepEqual((await host.sublingValues(["w:fr"]))["w:fr"], { pain: 1, chien: 1 });
});

test("a page that is on its way out cannot write into the next profile's words", async () => {
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  const old = { location: { reload() {} }, document: {} };
  const write = (word: string) =>
    bridge().request(
      "page",
      old,
      JSON.stringify({ op: "storage.set", items: { "w:de": JSON.stringify({ [word]: 1 }) } }),
    );
  await write("Brot");
  profiles("kim");
  await settled();
  await assert.rejects(write("Hund"));
  assert.deepEqual(await host.sublingValues(["w:de"]), {});
  profiles("sam");
  await settled();
  assert.deepEqual(await host.sublingValues(["w:de"]), { "w:de": { Brot: 1 } });
});

test("a store saves what is left before it opens another one", async () => {
  let slot: string | null = null;
  const store = new SublingStorage(() => {}, {
    load: () => loadStorage(slot),
    save: (text) => saveStorage(text, slot),
  });
  await saveStorage('{"local":{"a":"1"}}', null);
  await saveStorage('{"local":{"a":"2"}}', "x");
  await store.ready();
  store.write("local", { a: "3" });
  await store.reopen();
  slot = "x";
  await store.ready();
  assert.equal(store.read("local", ["a"]), '{"a":2}');
  assert.equal(JSON.parse((await loadStorage(null))!).local.a, "3");
});

test("Pier sync can be off while someone is signed in, and is on again for the next one", () => {
  session.signedIn(user("sam"), "pier");
  session.pauseCloud(true);
  session.signedIn(user("sam"), "again");
  assert.equal(session.cloudState().paused, true);
  session.signedIn(user("kim"), "other");
  assert.equal(session.cloudState().paused, false);
});

test("a profile whose words could not be opened gets them by itself once the save works", async (t) => {
  t.mock.method(console, "warn", () => {});
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  await saveStorage('{"local":{"w:it":"{\\"ciao\\":1}"}}', "kim");
  const save = localStorage.setItem;
  const full = (key: string, value: string) => {
    if (key.startsWith("harbor.subling.storage")) throw new Error("disk full");
    save(key, value);
  };
  const steps = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    localStorage.setItem = full;
    await host.setSublingValues({ "w:it": { pane: 1 } });
    profiles("kim");
    await steps();
    // Sam's words are not saved yet, so they are still the ones that are open.
    assert.deepEqual(await host.sublingValues(["w:it"]), { "w:it": { pane: 1 } });
    localStorage.setItem = save;
    t.mock.timers.tick(60_000);
    await steps();
    assert.deepEqual(await host.sublingValues(["w:it"]), { "w:it": { ciao: 1 } });
    const sam = JSON.parse((await loadStorage(null))!) as { local: Record<string, string> };
    assert.equal(sam.local["w:it"], '{"pane":1}');
  } finally {
    localStorage.setItem = save;
    t.mock.timers.reset();
  }
});

test("the words and sign-in of a deleted profile are never the next one's", async () => {
  await host.setSublingValues({ syncConfig: { token: "subling", login: "sam" } });
  await host.setSublingValues({ "w:it": { ciao: 1 } });
  owner.ownSubling();
  profiles("kim");
  await settled();
  await host.setSublingValues({ "w:it": { pane: 1 } });
  // Kim becomes the first one, and Sam is deleted.
  profiles("kim", ["kim", "lee"]);
  await settled();
  assert.deepEqual(await host.sublingValues(["w:it", "syncConfig"]), { "w:it": { pane: 1 } });
  assert.equal(owner.ownsSubling(), false);
  profiles("lee", ["kim", "lee"]);
  await settled();
  assert.deepEqual(await host.sublingValues(["w:it", "syncConfig"]), {});
  // Back again, such as from another device: their words are still theirs.
  profiles("sam");
  await settled();
  assert.deepEqual(await host.sublingValues(["w:it"]), { "w:it": { ciao: 1 } });
});

test("a sign-in that came for one profile is never used for another", async () => {
  await host.setSublingValues({ syncConfig: {}, syncState: {} });
  owner.ownSubling();
  profiles("kim");
  await settled();
  account.adoptSharedSubling({ token: "other", login: "kim" });
  await settled();
  profiles("sam");
  await settled();
  await settled();
  assert.deepEqual(engine.given, []);
  assert.equal((await host.sublingValues(["syncConfig"])).syncConfig instanceof Object, true);
  assert.equal(account.sublingAccount().login, null);
});

test("right after a switch the last profile's sign-in is not given out as the new one's", async () => {
  await host.setSublingValues({ syncConfig: { token: "subling", login: "sam" } });
  await settled();
  account.adoptSharedSubling({ token: "x" });
  await settled();
  assert.deepEqual(account.sharedSublingSignIn(), { token: "subling", login: "sam" });
  owner.ownSubling();
  profiles("kim");
  assert.equal(account.sharedSublingSignIn(), undefined);
  await settled();
  assert.equal(account.sharedSublingSignIn(), undefined, "whose words these are not says nothing");
});

test("only turning Subling's sign-in off counts as having none", async () => {
  await account.leaveSubling();
  account.adoptSharedSubling({ token: "x" });
  await settled();
  assert.equal(account.sharedSublingSignIn(), null);
  await host.setSublingValues({ syncConfig: {} });
  await settled();
  account.adoptSharedSubling({ token: "bad token" });
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
  await settled();
  assert.equal(account.sharedSublingSignIn(), undefined);
});

test("out of sight: it takes and shares a sign-in, holds the background only for that, and shows nothing", async () => {
  stop();
  await host.setSublingValues({ syncConfig: {}, syncState: {} });
  const holds: string[] = [];
  stop = account.followPierAccount(false, {
    shown: false,
    engine: () => {
      holds.push("on");
      return () => void holds.push("off");
    },
  });
  session.signedIn(user("sam"), "pier");
  await settled();
  assert.deepEqual(engine.given, [], "signing in to Pier turns nothing on");
  account.adoptSharedSubling({ token: "subling", login: "sam" });
  await settled();
  await settled();
  assert.deepEqual(engine.given, ["subling"]);
  assert.deepEqual(holds, ["on", "off"]);
  assert.deepEqual(account.sharedSublingSignIn(), { token: "subling", login: "sam" });
  const shown = account.sublingAccount();
  assert.deepEqual([shown.here, shown.login, account.sharedWithPier(shown)], [false, null, false]);
  account.adoptSharedSubling({ token: "other", login: "kim" });
  await settled();
  await account.leaveSubling();
  account.adoptSharedSubling({ token: "again", login: "sam" });
  await settled();
  assert.deepEqual(engine.given, ["subling"], "never over one that is there, never after off");
});

/** A Nuvio account with these profiles, and the one in this slot in use. */
const nuvio = (slot: number, here = [1, 2]) => {
  items.set("harbor.account-provider", "nuvio");
  items.set(
    "harbor.nuvio.state.v1",
    JSON.stringify({
      activeProfileIndex: slot,
      profiles: here.map((profile_index) => ({ profile_index })),
    }),
  );
  window.dispatchEvent(new Event("harbor:nuvio-profile-changed"));
};
const words = async () => (await host.sublingValues(["deck"])).deck ?? null;

test("Nuvio: from the sign-in on, every profile keeps its own words", async () => {
  nuvio(1);
  await settled();
  await host.setSublingValues({ deck: { together: 1 } });
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  assert.equal(account.sublingAccount().login, "Sam");
  await host.setSublingValues({ deck: { first: 1 } });

  nuvio(2);
  await settled();
  assert.deepEqual(await words(), { together: 1 });
  assert.equal((await host.sublingValues(["syncConfig"])).syncConfig, undefined);
  assert.equal(account.sublingAccount().mine, false);
  await host.setSublingValues({ deck: { second: 1 } });

  nuvio(1);
  await settled();
  assert.deepEqual(await words(), { first: 1 });
  assert.equal(account.sublingAccount().login, "Sam");
  await host.setSublingValues({ deck: null });
});

test("Nuvio: profiles that shared the words of who joined before go on with a copy", async () => {
  await host.setSublingValues({ deck: { together: 1 } });
  session.signedIn(user("sam"), "pier");
  await settled();
  await settled();
  assert.equal(account.sublingAccount().login, "Sam");

  nuvio(2);
  await settled();
  assert.deepEqual(await words(), { together: 1 });
  assert.equal(account.sublingAccount().login, null);
  await host.setSublingValues({ deck: { second: 1 } });
  nuvio(1);
  await settled();
  assert.deepEqual(await words(), { together: 1 });
  assert.equal(account.sublingAccount().login, "Sam");

  // A new person in the second place starts without the last one's words.
  items.delete(`${owner.NUVIO_STORE}2`);
  nuvio(2);
  await settled();
  assert.equal(await words(), null);
  nuvio(1);
  await settled();
  await host.setSublingValues({ deck: null });
});
