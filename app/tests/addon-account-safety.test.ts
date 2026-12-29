import assert from "node:assert/strict";
import test from "node:test";

const events = Object.assign(new EventTarget(), { location: { hostname: "app.test" } });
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

const { installFromUrl, uninstallAddon, loadInstalled } = await import("../src/lib/addon-store.ts");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");

type Row = { transportUrl: string; manifest: { id: string; name: string }; flags?: object };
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
    return json({ id, name: id.toUpperCase(), version: "1.0.0", resources: [], types: [] });
  }) as typeof fetch;
  return account;
}

function signIn(key: string | null) {
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "me", profiles: [{ id: "me", name: "Me", isPrimary: true }] }),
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

for (const [way, options] of Object.entries(WAYS)) {
  for (const [what, answer] of Object.entries(BAD)) {
    test(`an add-on ${way} leaves the account alone after ${what}`, async () => {
      const account = pretendAccount(["cinemeta", "one", "two"]);
      account.onRead = answer;
      const result = await installFromUrl("https://new.example/manifest.json", options);
      assert.equal(account.writes, 0);
      assert.deepEqual(names(account.rows), ["cinemeta", "one", "two"]);
      assert.equal(result.syncedToStremio, false);
      assert.deepEqual(
        loadInstalled().map((a) => a.id),
        ["new"],
      );
    });
  }
}

test("an add-on joins the account's list when it was read", async () => {
  const account = pretendAccount(["cinemeta", "one"]);
  const result = await installFromUrl("https://new.example/manifest.json");
  assert.equal(result.syncedToStremio, true);
  assert.deepEqual(names(account.rows), ["cinemeta", "one", "new"]);
});

test("an account that reads empty at the first sign-in is left alone", async () => {
  const account = pretendAccount([]);
  assert.equal((await installFromUrl("https://new.example/manifest.json")).syncedToStremio, false);
  assert.equal(account.writes, 0);
  assert.equal(loadInstalled().length, 1);
});

test("a list that was full a moment ago and now looks empty is not believed", async () => {
  const account = pretendAccount(["cinemeta", "one"]);
  await installFromUrl("https://first.example/manifest.json");
  account.writes = 0;
  account.onRead = () => json({ result: { addons: [] } });
  const result = await installFromUrl("https://new.example/manifest.json");
  assert.equal(account.writes, 0);
  assert.equal(result.syncedToStremio, false);
  assert.deepEqual(names(account.rows), ["cinemeta", "one", "first"]);
});

for (const [what, next] of Object.entries({ "signed out": null, "another account": "other-key" })) {
  test(`nothing is written when the list arrives after ${what}`, async () => {
    const account = pretendAccount(["cinemeta", "one"]);
    let arrived: (answer: Response) => void = () => {};
    let asked = () => {};
    const reading = new Promise<void>((resolve) => (asked = resolve));
    account.onRead = () => {
      asked();
      return new Promise((resolve) => (arrived = resolve));
    };
    const installing = installFromUrl("https://new.example/manifest.json", { newInstance: true });
    await reading;
    signIn(next);
    arrived(json({ result: { addons: account.rows } }));
    assert.equal((await installing).syncedToStremio, false);
    assert.equal(account.writes, 0);
  });
}

test("two add-ons placed at once both stay, though the list is slow", async () => {
  const account = pretendAccount(["cinemeta", "one"]);
  account.onRead = async () => {
    const rows = [...account.rows];
    await new Promise((resolve) => setTimeout(resolve, 5));
    return json({ result: { addons: rows } });
  };
  await Promise.all([
    installFromUrl("https://left.example/manifest.json", { newInstance: true }),
    installFromUrl("https://right.example/manifest.json", { newInstance: true }),
  ]);
  assert.deepEqual(names(account.rows).sort(), ["cinemeta", "left", "one", "right"]);
});

test("removing an add-on takes only that one off, and nothing after a failed read", async () => {
  const account = pretendAccount(["cinemeta", "one"]);
  const url = "https://new.example/manifest.json";
  await installFromUrl(url);
  account.writes = 0;
  account.onRead = () => json({}, 503);
  await uninstallAddon("new", url);
  assert.equal(account.writes, 0);
  account.onRead = null;
  await installFromUrl(url);
  await uninstallAddon("new", url);
  assert.deepEqual(names(account.rows), ["cinemeta", "one"]);
});
