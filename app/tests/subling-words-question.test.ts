import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Words of one account are here when another signs in. Every step is one start of the app on a
// pretend device: what is stored goes in, some things happen, and it comes out again.
type Stored = Record<string, string>;
type Act =
  | ["in" | "learn" | "offer", string]
  | ["out" | "forget" | "again" | "refuse" | "accept" | "off"]
  | ["profile", string]
  | ["answer", boolean];
type Step = { stored: Stored; acts: Act[]; quiet?: boolean };
type Seen = {
  ask: { of: string | null; pier: string } | null;
  words: string[];
  login: string | null;
  joins: string[];
  shares: string | null;
};
type Done = { stored: Stored; seen: Seen[] };

async function run({ stored, acts, quiet }: Step): Promise<Done> {
  const items = new Map(Object.entries(stored));
  let refused = false;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return items.size;
      },
      key: (at: number) => [...items.keys()][at] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refused && key.includes("account-")) throw new Error("no room");
        items.set(key, value);
      },
      removeItem: (key: string) => void items.delete(key),
    },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  const profile = (activeId: string) =>
    items.set(
      "harbor.profiles.v1",
      JSON.stringify({
        activeId,
        profiles: ["sam", "kid"].map((id, at) => ({ id, isPrimary: at === 0 })),
      }),
    );
  if (!items.has("harbor.profiles.v1")) profile("sam");
  const frame = { contentWindow: { location: { reload: () => ready() } } };
  Object.assign(globalThis, {
    document: { documentElement: {}, querySelectorAll: () => [frame] },
    MutationObserver: class {
      observe() {}
    },
  });
  console.warn = () => {};
  const host = await import("../src/lib/subling/host");
  const account = await import("../src/lib/subling/account");
  const session = await import("../src/lib/cloud/session");
  const joins: string[] = [];
  const engine = {
    location: { reload: () => ready() },
    document: {},
    SL: {
      sync: {
        link: async ({ token }: { token: string }) => {
          joins.push(token);
          const login = token.replace("pier-", "");
          await host.setSublingValues({
            syncConfig: { token, login },
            syncState: { lastSync: 1 },
          });
        },
      },
    },
  };
  type Bridge = { request(kind: string, frame: object, body: string): Promise<unknown> };
  const bridge = () => (window as unknown as { __sublingHost: Bridge }).__sublingHost;
  const ready = () => void bridge().request("engine", engine, '{"op":"engine.ready"}');
  host.installSublingHost();
  ready();
  const settled = async () => {
    for (let i = 0; i < 80; i++) await new Promise((done) => setImmediate(done));
  };
  account.followPierAccount(true, { shown: !quiet });
  // Somebody looks at the account, as its page does, so the words are read at once.
  if (!quiet) account.subscribeSublingSignIn(() => {});
  await settled();
  const words = async () =>
    ((await host.sublingValues(["w:es"]))["w:es"] ?? {}) as Record<string, number>;
  const seen: Seen[] = [];
  for (const [act, value] of acts) {
    const text = String(value);
    if (act === "in") session.signedIn({ login: text, name: null, picture: null }, `pier-${text}`);
    if (act === "again") {
      const { login, token } = session.cloudSession()!;
      session.signedIn({ login, name: null, picture: null }, `${token}`);
    }
    if (act === "out") session.signOutOfGitHub();
    if (act === "learn") await host.setSublingValues({ "w:es": { ...(await words()), [text]: 2 } });
    if (act === "offer") account.adoptSharedSubling({ token: `pier-${text}`, login: text });
    if (act === "answer") await account.answerWords(value as boolean);
    if (act === "off") await account.leaveSubling();
    if (act === "forget") items.delete("harbor.github.subling-stores.v1");
    if (act === "refuse") refused = true;
    if (act === "accept") refused = false;
    if (act === "profile") {
      profile(text);
      window.dispatchEvent(new Event("harbor:active-profile-changed"));
    }
    await settled();
    const { syncConfig } = (await host.sublingValues(["syncConfig"])) as {
      syncConfig?: { login?: string; token?: string };
    };
    const shared = account.sharedSublingSignIn() as { login?: string } | null | undefined;
    seen.push({
      ask: account.wordsQuestion?.() ?? null,
      words: Object.keys(await words()).sort(),
      login: syncConfig?.token ? (syncConfig.login ?? "") : null,
      joins: [...joins],
      shares: shared?.login ?? null,
    });
  }
  // A store is saved a moment after a change.
  await new Promise((done) => setTimeout(done, 900));
  return { stored: Object.fromEntries(items), seen };
}

const MARK = "\nDONE ";
if (process.env.WORDS_STEP) {
  const done = await run(JSON.parse(process.env.WORDS_STEP));
  process.stdout.write(MARK + JSON.stringify(done), () => process.exit(0));
}

function start(stored: Stored, acts: Act[], quiet = false): Done & { last: Seen } {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const args = process.execArgv.filter((arg) => !arg.startsWith("--test"));
  const out = execFileSync(process.execPath, [...args, fileURLToPath(import.meta.url)], {
    env: { ...env, WORDS_STEP: JSON.stringify({ stored, acts, quiet }) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const done = JSON.parse(out.slice(out.lastIndexOf(MARK) + MARK.length)) as Done;
  return { ...done, last: done.seen.at(-1)! };
}

/** Ana was here, learned two words and has signed out. */
const ana = () => start({}, [["in", "ana"], ["learn", "gato"], ["learn", "perro"], ["out"]]).stored;
const ANA = ["gato", "perro"];

if (!process.env.WORDS_STEP) {
  test("the first account takes the words that are here without a question", () => {
    const { last } = start({}, [
      ["learn", "gato"],
      ["in", "ana"],
    ]);
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ["gato"]);
    assert.equal(last.login, "ana");
  });

  test("another account is asked about, and nothing is joined before the answer", () => {
    const { last, stored } = start(ana(), [["in", "ben"]]);
    assert.deepEqual(last.ask, { of: "ana", pier: "ben" });
    assert.deepEqual(last.joins, []);
    assert.equal(last.shares, null);
    // Still the question after a restart, whatever closed the app.
    const next = start(stored, [["again"]]);
    assert.deepEqual(next.last.ask, { of: "ana", pier: "ben" });
    assert.deepEqual(next.last.joins, []);
  });

  test("kept out: they stay for the first person, and the two take turns", () => {
    let { last, stored } = start(ana(), [
      ["in", "ben"],
      ["answer", false],
    ]);
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, []);
    assert.equal(last.login, "ben", "signing in still turns the words on");
    ({ last, stored } = start(stored, [["learn", "casa"], ["out"], ["in", "ana"]]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ANA);
    ({ last, stored } = start(stored, [["learn", "sol"], ["out"]]));
    ({ last, stored } = start(stored, [["in", "ben"]]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ["casa"]);
    // Without signing out first, and written another way.
    ({ last, stored } = start(stored, [["in", "Ana"]]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, [...ANA, "sol"]);
    ({ last } = start(stored, [["again"]]));
    assert.deepEqual(last.words, [...ANA, "sol"]);
  });

  test("added: they are in both, and what comes after is not", () => {
    let { last, stored } = start(ana(), [
      ["in", "ben"],
      ["answer", true],
    ]);
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ANA);
    assert.equal(last.login, "ben");
    ({ last, stored } = start(stored, [
      ["learn", "casa"],
      ["in", "ana"],
    ]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ANA);
    assert.equal(last.login, "ana");
    ({ last } = start(stored, [["in", "ben"]]));
    assert.deepEqual(last.words, ["casa", ...ANA]);
  });

  test("the same account is never asked, and neither is anybody without words here", () => {
    let done = start(ana(), [["in", "ana"]]);
    assert.equal(done.last.ask, null);
    assert.deepEqual(done.last.words, ANA);
    done = start({}, [["in", "ana"], ["out"], ["in", "ben"]]);
    assert.equal(done.last.ask, null);
    assert.equal(done.last.login, "ben");
    assert.equal(start(done.stored, [["in", "ana"]]).last.login, "ana", "and she has hers");
  });

  test("a third account is asked about the words that are open", () => {
    const { stored } = start(ana(), [["in", "ben"], ["answer", false], ["learn", "casa"], ["out"]]);
    const { last } = start(stored, [["in", "cleo"]]);
    assert.deepEqual(last.ask, { of: "ben", pier: "cleo" });
  });

  test("words from before this was written down: nobody knows whose", () => {
    // Without a sign-in of Subling's there is nothing that tells it.
    const before = start(ana(), [["in", "ana"], ["off"], ["out"], ["forget"]]).stored;
    let { last, stored } = start(before, [["in", "ben"]]);
    assert.deepEqual(last.ask, { of: null, pier: "ben" });
    ({ last, stored } = start(stored, [["again"], ["answer", false]]));
    assert.deepEqual(last.words, []);
    // Whoever comes next is asked about them, as they may be theirs.
    ({ last, stored } = start(stored, [["in", "ana"]]));
    assert.deepEqual(last.ask, { of: null, pier: "ana" });
    ({ last, stored } = start(stored, [["again"], ["answer", true]]));
    assert.deepEqual(last.words, ANA);
    ({ last, stored } = start(stored, [["in", "ben"]]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, []);
    assert.deepEqual(start(stored, [["in", "ana"]]).last.words, ANA);
  });

  test("words from before with a sign-in are of the account that goes with it", () => {
    const before = start(ana(), [["forget"]]).stored;
    let { last, stored } = start(before, [
      ["in", "ben"],
      ["answer", false],
    ]);
    assert.deepEqual(last.words, []);
    ({ last, stored } = start(stored, [["in", "ana"]]));
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ANA);
  });

  test("an update while someone is signed in asks them nothing", () => {
    const now = start(ana(), [["in", "ana"], ["forget"]]).stored;
    const { last } = start(now, [["again"]]);
    assert.equal(last.ask, null);
    assert.deepEqual(last.words, ANA);
  });

  test("an answer that can't be saved joins nothing and is asked again after a start", () => {
    const { seen, stored } = start(ana(), [["in", "ben"], ["refuse"], ["answer", false]]);
    const { ask, words, joins } = seen.at(-1)!;
    assert.equal(ask, null, "not over and over");
    assert.deepEqual([words, joins], [ANA, []]);
    const { last } = start(stored, [["again"]]);
    assert.deepEqual(last.ask, { of: "ana", pier: "ben" });
  });

  test("another profile has its own words and is asked nothing", () => {
    const { seen } = start(ana(), [
      ["in", "ben"],
      ["profile", "kid"],
      ["profile", "sam"],
    ]);
    assert.deepEqual(
      seen.map(({ ask }) => ask?.of ?? null),
      ["ana", null, "ana"],
    );
  });

  test("on a TV the sign-in of another device waits for the answer", () => {
    const tv = start({}, [["in", "ana"], ["offer", "ana"], ["learn", "gato"], ["out"]], true);
    assert.deepEqual(tv.last.words, ["gato"]);
    let { last, stored } = start(
      tv.stored,
      [
        ["in", "ben"],
        ["offer", "ben"],
      ],
      true,
    );
    assert.deepEqual(last.ask, { of: "ana", pier: "ben" });
    assert.deepEqual(last.joins, []);
    ({ last, stored } = start(stored, [["again"], ["answer", false]], true));
    assert.deepEqual(last.words, []);
    assert.deepEqual(last.joins, ["pier-ben"]);
    ({ last } = start(stored, [["in", "ana"]], true));
    assert.deepEqual(last.words, ["gato"]);
  });
}
