import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// Subling joined out of sight, as on Google TV and Pier Server: what leaves with a Pier account.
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
let reloads = 0;
const frame = {
  contentWindow: {
    location: {
      reload: () => {
        reloads += 1;
        ready();
      },
    },
  },
};
Object.assign(globalThis, {
  document: { documentElement: {}, querySelectorAll: () => [frame] },
  MutationObserver: class {
    observe() {}
  },
});
items.set(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "sam", profiles: [{ id: "sam", isPrimary: true }] }),
);

const host = await import("../src/lib/subling/host");
const account = await import("../src/lib/subling/account");
const session = await import("../src/lib/cloud/session");

/** Subling's background page. `hold` keeps a sign-in under way until it is called. */
let answer: object | null = null;
let hold: Promise<void> | null = null;
const given: string[] = [];
const engine = {
  location: { reload: () => ready() },
  document: {},
  SL: {
    sync: {
      link: async ({ token }: { token: string }) => {
        given.push(token);
        await hold;
        if (answer) throw Object.assign(new Error("no"), answer);
        await host.setSublingValues({
          syncConfig: { token, login: `${token}-login` },
          syncState: { lastSync: 1 },
        });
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
  for (let i = 0; i < 80; i++) await new Promise((done) => setImmediate(done));
};
const kept = async () =>
  ((await host.sublingValues(["syncConfig"])).syncConfig as { token?: string })?.token;
const signIn = async (login: string) => {
  session.signedIn({ login, name: null, picture: null }, `pier-${login}`);
  await settled();
};
let stop = () => {};

beforeEach(async () => {
  stop();
  session.signOutOfGitHub();
  hold = answer = null;
  ready();
  await host.setSublingValues({ syncConfig: {}, syncState: {} });
  stop = account.followPierAccount(false, { shown: false });
  await settled();
  given.length = 0;
  reloads = 0;
});

test("signing out takes the sign-in along that came with the account, and the next person's comes", async () => {
  await signIn("ann");
  account.adoptSharedSubling({ token: "a1", login: "a1-login" });
  await settled();
  assert.equal(await kept(), "a1");
  session.signOutOfGitHub();
  await settled();
  assert.equal(await kept(), undefined);
  assert.equal(account.sharedSublingSignIn(), undefined);
  assert.ok(reloads > 0, "a sync still under way ends");

  await signIn("ben");
  assert.equal(account.sharedSublingSignIn(), undefined, "nothing of Ann for Ben");
  account.adoptSharedSubling({ token: "b1", login: "b1-login" });
  await settled();
  assert.equal(await kept(), "b1");
});

test("signing in as someone else, without signing out first, does the same", async () => {
  await signIn("ann");
  account.adoptSharedSubling({ token: "a2", login: "a2-login" });
  await settled();
  await signIn("ben");
  assert.equal(await kept(), undefined);
});

test("signing out while the sign-in is on its way: it does not come after all", async () => {
  let go = () => {};
  hold = new Promise((resolve) => (go = resolve));
  await signIn("ann");
  account.adoptSharedSubling({ token: "a3", login: "a3-login" });
  await settled();
  assert.deepEqual(given, ["a3"]);
  session.signOutOfGitHub();
  await settled();
  hold = null;
  await signIn("ben");
  account.adoptSharedSubling({ token: "b3", login: "b3-login" });
  await settled();
  assert.equal(await kept(), "b3");
  // What was under way answers late.
  go();
  await settled();
  assert.equal(await kept(), "b3");
  mock.timers.tick(600 * 60_000);
  await settled();
  assert.ok(!given.slice(1).includes("a3"), given.join());
});

test("an offer that still waits for its next try goes too", async () => {
  answer = { offline: true };
  await signIn("ann");
  account.adoptSharedSubling({ token: "a4", login: "a4-login" });
  await settled();
  session.signOutOfGitHub();
  await settled();
  answer = null;
  await signIn("ben");
  mock.timers.tick(600 * 60_000);
  await settled();
  assert.deepEqual(given, ["a4"]);
  assert.ok(![...items.values()].some((text) => text.includes('"a4"')), "and is written nowhere");
});

test("a sign-in made by hand stays, and is not given to the next person's account", async () => {
  await signIn("ann");
  await host.setSublingValues({ syncConfig: { token: "hand", login: "hand-login" } });
  await settled();
  account.adoptSharedSubling({ token: "a5", login: "a5-login" });
  await settled();
  assert.deepEqual(account.sharedSublingSignIn(), { token: "hand", login: "hand-login" });
  session.signOutOfGitHub();
  await settled();
  assert.equal(await kept(), "hand");
  await signIn("ben");
  assert.equal(await kept(), undefined, "it is with Ann's words");
  assert.equal(account.sharedSublingSignIn(), undefined);
  await signIn("ann");
  assert.deepEqual(account.sharedSublingSignIn(), { token: "hand", login: "hand-login" });
});

test("signing in by hand over the one that came makes it one's own", async () => {
  await signIn("ann");
  account.adoptSharedSubling({ token: "a6", login: "a6-login" });
  await settled();
  await host.setSublingValues({ syncConfig: { token: "hand6", login: "a6-login" } });
  await settled();
  session.signOutOfGitHub();
  await settled();
  assert.equal(await kept(), "hand6");
});

test("someone who signs in again gets their own back", async () => {
  await signIn("ann");
  account.adoptSharedSubling({ token: "a7", login: "a7-login" });
  await settled();
  session.signOutOfGitHub();
  await settled();
  await signIn("ann");
  account.adoptSharedSubling({ token: "a7", login: "a7-login" });
  await settled();
  assert.equal(await kept(), "a7");
});

test("the time kept of the last person's sign-in does not hold off the next one's", async () => {
  await signIn("ann");
  account.bookOfAnotherSignIn("sam");
  assert.equal(account.bookOfAnotherSignIn("sam"), false, "the same person goes on");
  session.signOutOfGitHub();
  await settled();
  assert.equal(account.bookOfAnotherSignIn("sam"), false, "nobody is signed in");
  await signIn("ben");
  assert.equal(account.bookOfAnotherSignIn("sam"), true);
  assert.equal(account.bookOfAnotherSignIn("sam"), false, "once");
});

test("a paired phone of someone who signed out does not bring their sign-in back", async () => {
  const phone = { token: "a8", login: "a8-login" };
  await signIn("ann");
  account.adoptSharedSubling(phone);
  await settled();
  assert.equal(account.sublingOfAnother(phone), false);
  session.signOutOfGitHub();
  await settled();
  assert.equal(account.sublingOfAnother(phone), true);
  await signIn("ben");
  assert.equal(account.sublingOfAnother(phone), true);
  assert.equal(account.sublingOfAnother({ token: "b8", login: "ben" }), false);
});

test("the same where Subling's sign-in is on the account page, and nothing is asked about it", async () => {
  stop();
  stop = account.followPierAccount(false, { leaves: true });
  await settled();
  await signIn("ann");
  account.adoptSharedSubling({ token: "a9", login: "ann" });
  await settled();
  assert.equal(await kept(), "a9");
  assert.equal(account.sharedWithPier(account.sublingAccount()), false);
  session.signOutOfGitHub();
  await settled();
  assert.equal(await kept(), undefined);
  await signIn("ben");
  assert.equal(await kept(), undefined);
});
