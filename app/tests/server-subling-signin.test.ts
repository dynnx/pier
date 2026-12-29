import assert from "node:assert/strict";
import { test } from "node:test";

// One tab of Pier Server, with the server and Subling's background page pretended.
const items = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  },
});
type Stored = Record<string, Record<string, unknown>>;
const server = {
  rev: 0,
  words: { sam: {}, kim: {} } as Stored,
  turn: "yes",
  turns: [] as object[],
};
const page = Object.assign(new EventTarget(), {
  __HARBOR_SERVER__: { page: "p1", version: "1", ffmpeg: false },
  fetch: async (path: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    let answer: object = { turn: server.turn };
    if (path.endsWith("/turn")) server.turns.push(body);
    else if (path.endsWith("/load")) {
      const groups = Object.entries(server.words[body.profile]).map(([group, value]) => ({
        area: "local",
        group,
        text: JSON.stringify({ [group]: value }),
      }));
      answer = { rev: (server.rev += 1), groups };
    } else {
      for (const { key, value, set } of body.changes)
        server.words[body.profile][key] =
          value ?? Object.assign({}, server.words[body.profile][key], set);
      answer = { rev: (server.rev += 1), groups: [] };
    }
    return new Response(JSON.stringify(answer));
  },
});
Object.defineProperty(globalThis, "window", { configurable: true, value: page });
Object.assign(globalThis, {
  document: { documentElement: {} },
  MutationObserver: class {
    observe() {}
  },
});

const host = await import("../src/lib/subling/host");
const account = await import("../src/lib/subling/account");
const session = await import("../src/lib/cloud/session");

const settled = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const open = (activeId: string) => {
  const profiles = ["sam", "kim"].map((id, i) => ({ id, isPrimary: i === 0 }));
  items.set("harbor.profiles.v1", JSON.stringify({ activeId, profiles }));
  page.dispatchEvent(new Event("harbor:active-profile-changed"));
};
const given: string[] = [];
let answers = true;
const engine = {
  location: { reload: () => ready() },
  document: {},
  SL: {
    sync: {
      link: async ({ token }: { token: string }) => {
        given.push(token);
        if (!answers) return await new Promise<never>(() => {});
        await host.setSublingValues({ syncConfig: { token, login: token } });
        return { login: token };
      },
    },
  },
};
const ready = () =>
  void (
    page as unknown as {
      __sublingHost: { request(kind: string, frame: object, body: string): Promise<unknown> };
    }
  ).__sublingHost.request("engine", engine, '{"op":"engine.ready"}');

open("sam");
host.installSublingHost();
ready();

test("Pier Server signs each profile's Subling in with its own sign-in, one tab at a time", async (t) => {
  const said: unknown[] = [];
  for (const level of ["log", "warn", "error"] as const)
    t.mock.method(console, level, (...words: unknown[]) => void said.push(...words));
  const stop = account.followPierAccount(true);
  t.after(stop);
  session.signedIn({ login: "sam", name: null, picture: null }, "pier");
  await settled();
  assert.deepEqual(given, [], "signing in to Pier turns nothing on");

  // Another tab is at it: this one waits, and takes what that tab saved.
  server.turn = "wait";
  account.adoptSharedSubling({ token: "samtoken", login: "sam" });
  await settled();
  assert.deepEqual(given, []);
  server.turn = "yes";
  open("sam");
  await settled();
  assert.deepEqual(given, ["samtoken"]);
  assert.deepEqual(account.sharedSublingSignIn(), { token: "samtoken", login: "samtoken" });
  assert.equal(account.sublingAccount().login, "samtoken", "the account page shows it");
  assert.equal(account.sublingAccount().follows, false, "signing in to Pier turns nothing on");

  open("kim");
  assert.equal(account.sharedSublingSignIn(), undefined);
  await settled();
  assert.equal(account.sharedSublingSignIn(), undefined);
  account.adoptSharedSubling({ token: "kimtoken", login: "kim" });
  await settled(1500);
  assert.deepEqual(server.words.kim.syncConfig, { token: "kimtoken", login: "kimtoken" });
  assert.deepEqual(server.words.sam.syncConfig, { token: "samtoken", login: "samtoken" });
  assert.deepEqual(server.turns.at(-1), { profile: "kim", page: "p1" }, "no sign-in in the asking");
  assert.ok(!/samtoken|kimtoken/.test(said.map(String).join(" ")));

  // Turned off by another tab in the meantime.
  await host.setSublingValues({ syncConfig: { off: true } });
  account.adoptSharedSubling({ token: "later", login: "kim" });
  await settled();
  assert.deepEqual(given, ["samtoken", "kimtoken"]);
  assert.equal(account.sharedSublingSignIn(), null);
});

test("a switch of profile halfway does not leave this tab waiting for ever", async (t) => {
  t.mock.method(console, "warn", () => {});
  await settled(1500); // What the test before changed is on the server by now.
  server.words.sam = {};
  server.words.kim = {};
  const stop = account.followPierAccount(true);
  t.after(stop);
  open("sam");
  await settled();
  open("kim");
  await settled();
  answers = false;
  account.adoptSharedSubling({ token: "halfway" });
  await settled();
  assert.equal(given.at(-1), "halfway");
  answers = true;
  open("sam");
  await settled();
  account.adoptSharedSubling({ token: "after" });
  await settled(1500);
  assert.equal(given.at(-1), "after");
  assert.deepEqual(server.words.kim, {});
});

test("another account on Pier Server is asked nothing and turns nothing on", async (t) => {
  t.mock.method(console, "warn", () => {});
  await settled(1500);
  server.words.sam = { "w:es": { gato: 2 } };
  const stop = account.followPierAccount(true);
  t.after(stop);
  open("sam");
  await settled();
  const before = [...given];
  for (const login of ["ana", "ben"]) {
    session.signOutOfGitHub();
    await settled();
    session.signedIn({ login, name: null, picture: null }, `pier-${login}`);
    await settled();
    assert.equal(account.wordsQuestion(), null, login);
    assert.deepEqual(given, before, `${login}: signing in to Pier turns nothing on`);
  }
  await settled(1500);
  assert.deepEqual(server.words.sam["w:es"], { gato: 2 });
  assert.equal(account.sublingAccount().login, null);
});
