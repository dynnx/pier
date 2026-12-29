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

const { installAddon, installFromUrl, uninstallAddon, loadInstalled } =
  await import("../src/lib/addon-store.ts");
const { cachedUserAddons, getUserAddonsRaw, invalidateUserAddons } =
  await import("../src/lib/addons.ts");
const { saveCollectionOrder } = await import("../src/lib/addons-store/reorder.ts");
const { saveOrderToAccount } = await import("../src/lib/addons-store/installed-order.ts");
const { moveDeviceAddonsToAccount } = await import("../src/lib/addons-store/move-to-account.ts");
const { noteAsked } = await import("../src/lib/addons-store/empty-account.ts");
const { writeStremioSession } = await import("../src/lib/stremio-session.ts");

const address = (id: string) => `https://${id}.example/manifest.json`;
const row = (id: string): any => ({
  transportUrl: address(id),
  transportName: "",
  manifest: { id, name: id.toUpperCase() },
  flags: { official: false, protected: id === "cinemeta" },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const list = (addons: unknown) => json({ result: { addons } });
const names = (rows: any[]) => rows.map((r) => r?.manifest?.id);

function signIn(key: string | null, profile = "me") {
  store.set(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: profile,
      profiles: [
        { id: "me", name: "Me", isPrimary: true },
        { id: "kim", name: "Kim" },
      ],
    }),
  );
  writeStremioSession(profile, key ? JSON.stringify({ authKey: key, user: { _id: "u" } }) : null);
}

let turn = 0;
/** A pretend Stremio with one account per key. */
function pretendStremio(ids: string[]) {
  const key = `ind-${++turn}`;
  store.clear();
  signIn(key);
  const s = {
    key,
    accounts: { [key]: ids.map(row) } as Record<string, any[]>,
    writes: 0,
    onRead: null as null | (() => Response | Promise<Response>),
    onWrite: null as null | (() => Response | Promise<Response>),
    onManifest: null as null | (() => Promise<void>),
    get rows() {
      return s.accounts[key];
    },
  };
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.endsWith("/addonCollectionGet"))
      return s.onRead ? s.onRead() : list(s.accounts[body.authKey]);
    if (url.endsWith("/addonCollectionSet")) {
      s.writes += 1;
      if (s.onWrite) return s.onWrite();
      s.accounts[body.authKey] = body.addons;
      return json({ result: { success: true } });
    }
    await s.onManifest?.();
    const id = new URL(url).hostname.split(".")[0].replace(/-.*/, "");
    return json({ id, name: id.toUpperCase(), version: "1.0.0", resources: [], types: [] });
  }) as typeof fetch;
  return s;
}

test("EMPTY 1: the app just showed three add-ons, then one empty answer, add by sync", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  assert.equal((await cachedUserAddons(s.key)).length, 3);
  s.onRead = () => list([]);
  await installFromUrl(address("new"), { newInstance: true });
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two"]);
});

test("EMPTY 2: same, with 'move to my account'", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  assert.equal((await getUserAddonsRaw(s.key))?.length, 3);
  s.onRead = () => list([]);
  await moveDeviceAddonsToAccount(s.key, [
    { id: "new", transportUrl: address("new"), installedAt: 1 } as any,
  ]);
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two"]);
});

test("EMPTY 3: first change on a device that never saw the account, one empty answer", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  let n = 0;
  s.onRead = () => list(n++ ? s.rows : []);
  await installFromUrl(address("new"), { newInstance: true });
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two"]);
  await cachedUserAddons(s.key);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two", "new"]);
});

test("EMPTY 3b: once the person was asked about the empty account, now it has add-ons", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  noteAsked("stremio:u");
  s.onRead = () => list([]);
  await installFromUrl(address("new"), { newInstance: true });
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two"]);
});

test("EMPTY 4: moving, then an empty answer, after a change in this run", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  await installFromUrl(address("first"));
  s.onRead = () => list([]);
  await moveDeviceAddonsToAccount(s.key, [
    { id: "new", transportUrl: address("new"), installedAt: 1 } as any,
  ]);
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "two", "first"]);
});

for (const [what, bad] of Object.entries({
  "a null row": [null, row("one")],
  "only null rows": [null, null],
})) {
  test(`SHAPE: ${what}: no write and no thrown error`, async () => {
    const s = pretendStremio(["cinemeta", "one"]);
    s.onRead = () => list(bad);
    const result = await installFromUrl(address("new"), { newInstance: true }).catch((e) => e);
    assert.equal(s.writes, 0);
    assert.ok(!(result instanceof Error), `threw: ${result}`);
  });
}

test("SHAPE: a broken row does not hide the good add-ons", async () => {
  const s = pretendStremio([]);
  s.onRead = () => list([null, row("one"), "busy"]);
  assert.deepEqual(names(await cachedUserAddons(s.key)), ["one"]);
});

test("SHAPE: rows that are no add-ons are not written back", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.onRead = () => list(["busy", { message: "try later" }]);
  await installFromUrl(address("new"), { newInstance: true }).catch(() => {});
  assert.deepEqual(names(s.rows), ["cinemeta", "one"]);
});

test("SHAPE: an error that also carries an empty list is an error", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.onRead = () => json({ error: { message: "Session expired" }, result: { addons: [] } });
  await installFromUrl(address("new"), { newInstance: true });
  assert.deepEqual(names(s.rows), ["cinemeta", "one"]);
});

test("SHAPE: a row's own fields survive a change", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.rows[1] = { ...s.rows[1], transportName: "http", flags: { official: true, protected: true } };
  const before = structuredClone(s.rows);
  await installFromUrl(address("new"));
  assert.deepEqual(s.rows.slice(0, 2), before);
});

for (const [what, bad] of Object.entries({
  "an error body with status 200": () => json({ error: { message: "expired" } }),
  "a server error": () => json({}, 500),
  "success: false": () => json({ result: { success: false } }),
})) {
  test(`WRITE answered with ${what} is not told as synced`, async () => {
    const s = pretendStremio(["cinemeta", "one"]);
    s.onWrite = bad;
    assert.equal((await installFromUrl(address("new"))).syncedToStremio, false);
  });
}

for (const answer of ["error", "empty"] as const)
  test(`REORDER writes nothing after ${answer}`, async () => {
    const s = pretendStremio(["cinemeta", "one", "two"]);
    const base = (await getUserAddonsRaw(s.key))!;
    const next = [base[1], base[0], base[2]];
    s.onRead = () => (answer === "error" ? json({ error: { message: "x" } }) : list([]));
    assert.equal((await saveCollectionOrder(s.key, base, next, false)).ok, false);
    await saveOrderToAccount(s.key, [address("two"), address("one")]);
    assert.equal(s.writes, 0);
  });

test("AT ONCE: add, remove, reorder and move together lose nothing", async () => {
  const s = pretendStremio(["cinemeta", "one", "two"]);
  s.onRead = async () => {
    const rows = structuredClone(s.rows);
    await new Promise((r) => setTimeout(r, 5));
    return list(rows);
  };
  const base = structuredClone(s.rows);
  await Promise.all([
    installFromUrl(address("left"), { newInstance: true }),
    saveCollectionOrder(s.key, base, [base[2], base[0], base[1]], false),
    uninstallAddon("one", address("one")),
    moveDeviceAddonsToAccount(s.key, [
      { id: "moved", transportUrl: address("moved"), installedAt: 1 } as any,
    ]),
    installFromUrl(address("right"), { newInstance: true }),
  ]);
  assert.deepEqual(names(s.rows).sort(), ["cinemeta", "left", "moved", "right", "two"]);
});

test("AT ONCE: a read that fails does not block the next change", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  let n = 0;
  s.onRead = () => (n++ ? list(s.rows) : Promise.reject(new TypeError("offline")));
  await Promise.all([
    installFromUrl(address("a"), { newInstance: true }),
    installFromUrl(address("b"), { newInstance: true }),
  ]);
  assert.equal(s.rows.length, 3);
});

test("SWITCH: profile switched while the manifest loads: Kim gets nothing", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.accounts["kim-key"] = [row("cinemeta"), row("kims")];
  s.onManifest = async () => signIn("kim-key", "kim");
  await installFromUrl(address("new"), { newInstance: true });
  assert.deepEqual(names(s.accounts["kim-key"]), ["cinemeta", "kims"]);
  assert.equal(loadInstalled().length, 0);
  // It went where it was asked for: my list and my account.
  assert.deepEqual(
    loadInstalled("me").map((a) => a.id),
    ["new"],
  );
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "new"]);
});

test("SWITCH: same moment, replacing a set-up add-on must not take Kim's off", async () => {
  const s = pretendStremio(["cinemeta"]);
  signIn("kim-key", "kim");
  s.accounts["kim-key"] = [row("cinemeta")];
  await installFromUrl(address("tor-kim"));
  signIn(s.key, "me");
  s.onManifest = async () => signIn("kim-key", "kim");
  await installAddon("tor", address("tor-me"));
  assert.deepEqual(
    s.accounts["kim-key"].map((r) => r.transportUrl),
    [address("cinemeta"), address("tor-kim")],
  );
});

test("REMOVE: the only add-on of an account, and one the account lacks", async () => {
  const s = pretendStremio(["one"]);
  await uninstallAddon("gone", address("gone"));
  assert.equal(s.writes, 0);
  await uninstallAddon("one", address("one"));
  assert.deepEqual(s.rows, []);
  // Emptying it here changes nothing: others may have been added elsewhere since.
  assert.equal((await installFromUrl(address("new"))).syncedToStremio, false);
  assert.deepEqual(s.rows, []);
  assert.deepEqual(
    loadInstalled().map((a) => a.id),
    ["new"],
  );
});

test("GUARD: an account that reads empty is never written to, however long it stays that way", async () => {
  const s = pretendStremio(["one"]);
  await installFromUrl(address("two"));
  s.accounts[s.key] = [];
  s.writes = 0;
  const now = Date.now;
  try {
    for (const days of [0, 1, 20]) {
      Date.now = () => now() + days * 86_400_000;
      assert.equal((await installFromUrl(address(`n${days}`))).syncedToStremio, false);
      invalidateUserAddons();
      await cachedUserAddons(s.key);
      await new Promise((r) => setTimeout(r, 30));
    }
  } finally {
    Date.now = now;
  }
  assert.equal(s.writes, 0);
  assert.equal(loadInstalled().length, 4);
});

test("WAITING: an add that met an empty answer is sent once the list reads well again", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await cachedUserAddons(s.key);
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  assert.equal(s.writes, 0);
  s.onRead = null;
  invalidateUserAddons();
  await cachedUserAddons(s.key);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(names(s.rows), ["cinemeta", "one", "new"]);
  invalidateUserAddons();
  await cachedUserAddons(s.key);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(s.writes, 1);
});

test("WAITING: an add taken off again meanwhile is not sent", async () => {
  const s = pretendStremio(["cinemeta"]);
  s.onRead = () => json({}, 503);
  await installFromUrl(address("new"));
  await uninstallAddon("new", address("new"));
  s.onRead = null;
  events.dispatchEvent(new Event("online"));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(names(s.rows), ["cinemeta"]);
});

test("LEFTOVER: replaced while the list failed, then again when it works: old one is gone", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installAddon("tor", address("tor-key1"));
  s.onRead = () => json({}, 503);
  await installAddon("tor", address("tor-key2"));
  s.onRead = null;
  await installAddon("tor", address("tor-key2"));
  assert.deepEqual(
    s.rows.map((r) => r.transportUrl),
    [address("cinemeta"), address("tor-key2")],
  );
  assert.equal(loadInstalled().length, 1);
});

const again = async () => {
  events.dispatchEvent(new Event("online"));
  await new Promise((r) => setTimeout(r, 30));
};

test("LEFTOVER: replaced while the list failed: the old address goes when Stremio is back", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installAddon("tor", address("tor-key1"));
  s.onRead = () => json({}, 503);
  await installAddon("tor", address("tor-key2"));
  await installAddon("tor", address("tor-key3"));
  s.onRead = null;
  await again();
  assert.deepEqual(
    s.rows.map((r) => r.transportUrl),
    [address("cinemeta"), address("tor-key3")],
  );
});

for (const [way, url] of [
  ["by its address", address("one")],
  ["by its id", undefined],
] as const)
  test(`LEFTOVER: taken off ${way} while the list failed: gone from the account later`, async () => {
    const s = pretendStremio(["cinemeta"]);
    await installFromUrl(address("one"));
    s.onRead = () => json({}, 503);
    await uninstallAddon("one", url);
    assert.deepEqual(names(s.rows), ["cinemeta", "one"]);
    s.onRead = null;
    await again();
    assert.deepEqual(names(s.rows), ["cinemeta"]);
  });

test("LEFTOVER: taken off, then added again before Stremio is back: it stays", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installFromUrl(address("one"));
  s.onRead = () => json({}, 503);
  await uninstallAddon("one", address("one"));
  await installFromUrl(address("one"));
  s.onRead = null;
  await again();
  assert.deepEqual(names(s.rows), ["cinemeta", "one"]);
});

test("LEFTOVER: what waits for one account is not sent to another", async () => {
  const s = pretendStremio(["cinemeta"]);
  s.onRead = () => json({}, 503);
  await installFromUrl(address("new"));
  s.accounts["other-key"] = [row("cinemeta")];
  signIn("other-key");
  store.set(
    "harbor.auth.me",
    JSON.stringify({ authKey: "other-key", user: { _id: "someone else" } }),
  );
  s.onRead = null;
  await again();
  assert.deepEqual(names(s.accounts["other-key"]), ["cinemeta"]);
});

test("LEFTOVER: no key is kept with what waits", async () => {
  const s = pretendStremio(["cinemeta"]);
  s.onRead = () => json({}, 503);
  await installFromUrl(address("new"));
  for (const [key, value] of store)
    if (key.startsWith("harbor.addons.")) assert.ok(!(key + value).includes(s.key));
});
