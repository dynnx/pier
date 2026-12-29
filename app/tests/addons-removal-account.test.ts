import assert from "node:assert/strict";
import test from "node:test";
import { removeInTurn } from "../src/lib/addons-store/bulk-remove.ts";

const events = Object.assign(new EventTarget(), {
  location: { hostname: "app.test" },
});
(globalThis as { window?: unknown }).window = events;
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};

const { installFromUrl, uninstallAddon, loadInstalled, sendRemovals } =
  await import("../src/lib/addon-store.ts");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");

type Row = {
  transportUrl: string;
  manifest: { id: string; name: string };
  flags?: object;
};
type Answer = () => Response | Promise<Response>;

const row = (id: string): Row => ({
  transportUrl: `https://${id}.example/manifest.json`,
  manifest: { id, name: id.toUpperCase() },
  flags: { official: false, protected: id === "cinemeta" },
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const names = (rows: Row[]) => rows.map((r) => r.manifest.id);

let turn = 0;
/** A pretend Stremio account, signed in here under a key of its own. */
function pretendAccount(ids: string[]) {
  const key = `key-${++turn}`;
  store.clear();
  signIn(key);
  const account = {
    key,
    rows: ids.map(row),
    writes: 0,
    onRead: null as Answer | null,
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/addonCollectionGet"))
      return account.onRead ? account.onRead() : json({ result: { addons: account.rows } });
    if (url.endsWith("/addonCollectionSet")) {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.authKey, key);
      account.writes += 1;
      account.rows = body.addons;
      return json({ result: { success: true } });
    }
    const id = new URL(url).hostname.split(".")[0];
    return json({
      id,
      name: id.toUpperCase(),
      version: "1.0.0",
      resources: [],
      types: [],
    });
  }) as typeof fetch;
  return account;
}

function signIn(key: string | null) {
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "me",
      profiles: [{ id: "me", name: "Me", isPrimary: true }],
    }),
  );
  writeStremioSession("me", key ? JSON.stringify({ authKey: key, user: { _id: "u" } }) : null);
}

const WAYS = {
  "added by hand": {},
  "added by sync": { newInstance: true },
};
const BAD: Record<string, Answer> = {
  "a server error": () => json({}, 503),
  "no connection": () => Promise.reject(new TypeError("offline")),
  "an error message": () => json({ error: { message: "Session does not exist" } }),
  "a null result": () => json({ result: null }),
  "a result without a list": () => json({ result: {} }),
  "a null list": () => json({ result: { addons: null } }),
  "text instead of data": () => new Response("<html>busy</html>", { status: 200 }),
};

const at = (id: string) => `https://${id}.example/manifest.json`;
const settle = (ms = 80) => new Promise((go) => setTimeout(go, ms));
const online = async () => {
  events.dispatchEvent(new Event("online"));
  await settle();
};
const drop = (id: string) => ({
  key: id,
  remove: () => uninstallAddon(id, at(id), { oneOfSeveral: true }),
});

test("several go in one write, the others stay", async () => {
  const a = pretendAccount(["cinemeta", "one", "two", "three", "four"]);
  await removeInTurn(["one", "three"].map(drop), sendRemovals);
  assert.deepEqual([names(a.rows), a.writes], [["cinemeta", "two", "four"], 1]);
});
for (const [what, bad] of Object.entries(BAD))
  test(`the send fails (${what}): nothing lost, gone after it is back`, async () => {
    const a = pretendAccount(["cinemeta", "one", "two", "three"]);
    a.onRead = bad;
    await removeInTurn(["one", "two"].map(drop), sendRemovals);
    assert.deepEqual(names(a.rows), ["cinemeta", "one", "two", "three"]);
    a.onRead = null;
    await online();
    assert.deepEqual(names(a.rows), ["cinemeta", "three"]);
  });
test("closed before the account was told: it is told at the next start", async () => {
  const a = pretendAccount(["cinemeta", "one", "two", "three"]);
  await removeInTurn(["one", "two"].map(drop));
  assert.equal(a.writes, 0);
  await online();
  assert.deepEqual(names(a.rows), ["cinemeta", "three"]);
});
test("another device adds one while these go: it stays", async () => {
  const a = pretendAccount(["cinemeta", "one", "two"]);
  await removeInTurn(["one"].map(drop), async () => {
    a.rows.push(row("new"));
    await sendRemovals();
  });
  assert.deepEqual(names(a.rows), ["cinemeta", "two", "new"]);
});
test("one put back here before the account was told stays", async () => {
  const a = pretendAccount(["cinemeta", "one", "two"]);
  await removeInTurn(["one", "two"].map(drop));
  await installFromUrl(at("one"));
  await sendRemovals();
  await online();
  assert.deepEqual(names(a.rows).sort(), ["cinemeta", "one"]);
});
test("one in the middle fails: only that one stays in the account", async () => {
  const a = pretendAccount(["cinemeta", "one", "two", "three"]);
  const r = await removeInTurn(
    [
      drop("one"),
      {
        key: "two",
        remove: async () => {
          throw new Error("x");
        },
      },
      drop("three"),
    ],
    sendRemovals,
  );
  assert.deepEqual(
    [r!.removed, names(a.rows)],
    [
      ["one", "three"],
      ["cinemeta", "two"],
    ],
  );
});
test("two profiles on one account, each took one off before it was told", async () => {
  const a = pretendAccount(["cinemeta", "one", "two", "three"]);
  const who = (id: string) => {
    store.set(
      "harbor.profiles.v1",
      JSON.stringify({
        activeId: id,
        profiles: [
          { id: "me", name: "Me", isPrimary: true },
          { id: "you", name: "You", isPrimary: false },
        ],
      }),
    );
    writeStremioSession(id, JSON.stringify({ authKey: a.key, user: { _id: "u" } }));
  };
  who("me");
  await uninstallAddon("one", at("one"), { oneOfSeveral: true });
  who("you");
  await uninstallAddon("two", at("two"), { oneOfSeveral: true });
  await sendRemovals();
  const now = names(a.rows);
  who("me");
  await online();
  assert.deepEqual(names(a.rows), ["cinemeta", "three"]);
});
test("storage full: the add-on is not called deleted, or it really goes", async () => {
  const a = pretendAccount(["cinemeta", "one", "two"]);
  await installFromUrl(at("one"));
  const real = localStorage.setItem;
  localStorage.setItem = () => {
    throw new DOMException("full", "QuotaExceededError");
  };
  const r = await removeInTurn(["one", "two"].map(drop), sendRemovals);
  localStorage.setItem = real;
  await online();
  for (const id of r!.removed) assert.ok(!names(a.rows).includes(id), `${id} is said to be gone`);
});
test("a profile that only sees another profile's account: nothing there changes and nothing is called deleted", async () => {
  const a = pretendAccount(["cinemeta", "one", "two"]);
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: "you",
      profiles: [
        { id: "me", name: "Me", isPrimary: true },
        { id: "you", name: "You", isPrimary: false },
      ],
    }),
  );
  await installFromUrl(at("one"));
  const r = await removeInTurn(
    [
      {
        key: "one",
        remove: () =>
          uninstallAddon("one", at("one"), {
            oneOfSeveral: true,
            elsewhere: true,
          }),
      },
    ],
    sendRemovals,
  );
  assert.deepEqual(r!.removed, []);
  assert.match(String((r!.failed[0].problem as Error).message), /another account/);
  assert.equal(loadInstalled().length, 0, "its own copy went");
  assert.deepEqual([names(a.rows), a.writes], [["cinemeta", "one", "two"], 0]);
});
