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

const { installAddon, installFromUrl, loadInstalled, uninstallAddon } =
  await import("../src/lib/addon-store.ts");
const { cachedUserAddons, getUserAddonsRaw, invalidateUserAddons } =
  await import("../src/lib/addons.ts");
const { saveCollectionOrder } = await import("../src/lib/addons-store/reorder.ts");
const { moveDeviceAddonsToAccount } = await import("../src/lib/addons-store/move-to-account.ts");
const { saveOrderToAccount } = await import("../src/lib/addons-store/installed-order.ts");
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

/** Runs `work` as if `minutes` had gone by. */
async function later<T>(minutes: number, work: () => Promise<T>): Promise<T> {
  const now = Date.now;
  Date.now = () => now() + minutes * 60_000;
  try {
    return await work();
  } finally {
    Date.now = now;
  }
}
const settle = () => new Promise((r) => setTimeout(r, 40));

test("CONTROL: an empty answer, a good one, and an empty one an hour later", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await cachedUserAddons(s.key);
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  s.onRead = null;
  invalidateUserAddons();
  await getUserAddonsRaw(s.key);
  await settle();
  s.onRead = () => list([]);
  await later(61, () => installFromUrl(address("more")));
  assert.ok(names(s.rows).includes("one"));
});

test("TWICE: two bad answers an hour apart, the app closed in between", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await cachedUserAddons(s.key);
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  assert.deepEqual(names(s.rows), ["cinemeta", "one"]);
  await later(61, () => installFromUrl(address("more")));
  assert.ok(names(s.rows).includes("one"), `the account now holds ${names(s.rows)}`);
});

test("BY ITSELF: an add that waits must not replace the account when the screen is only looked at", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await cachedUserAddons(s.key);
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  await later(61, async () => {
    invalidateUserAddons();
    await cachedUserAddons(s.key);
    await settle();
  });
  assert.ok(names(s.rows).includes("one"), `the account now holds ${names(s.rows)}`);
});

test("CLOCK: years behind at the first bad answer, then set right", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await cachedUserAddons(s.key);
  s.onRead = () => list([]);
  await later(-60 * 24 * 365 * 5, () => installFromUrl(address("new")));
  await installFromUrl(address("more"));
  assert.ok(names(s.rows).includes("one"), `the account now holds ${names(s.rows)}`);
});

test("NAME: the size noted before the account's id was known still counts", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  writeStremioSession("me", JSON.stringify({ authKey: s.key, user: {} }));
  await getUserAddonsRaw(s.key);
  writeStremioSession("me", JSON.stringify({ authKey: s.key, user: { _id: "u" } }));
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  assert.ok(names(s.rows).includes("one"), `the account now holds ${names(s.rows)}`);
});

test("NEW DEVICE: only empty answers for an account never seen here", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.onRead = () => list([]);
  await installFromUrl(address("new"));
  assert.ok(names(s.rows).includes("one"), `the account now holds ${names(s.rows)}`);
});

test("SWITCH: replaced for me while Kim is open leaves Kim's own lists alone", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installAddon("tor", address("tor-key1"));
  await saveCollectionOrder([address("tor-key1"), address("cinemeta")] as any).catch(() => {});
  s.accounts["kim-key"] = [row("cinemeta")];
  const before = () =>
    JSON.stringify([...store].filter(([k]) => /kim/.test(k) && !/auth/.test(k)).sort());
  let kims = "";
  s.onManifest = async () => {
    signIn("kim-key", "kim");
    kims = before();
  };
  await installAddon("tor", address("tor-key2"));
  await settle();
  assert.equal(before(), kims);
  assert.deepEqual(names(s.accounts["kim-key"]), ["cinemeta"]);
});

test("MOVE: to an account that reads empty and was never seen here", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.onRead = () => list([]);
  const result = await moveDeviceAddonsToAccount(s.key, [
    { id: "new", transportUrl: address("new"), installedAt: 1 } as any,
  ]);
  assert.deepEqual(result, { ok: false, stage: "fetch", skipped: [] });
  assert.equal(s.writes, 0);
});

test("ORDER: an empty answer is not an order that was saved", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  s.onRead = () => list([]);
  assert.equal(await saveOrderToAccount(s.key, [address("one"), address("cinemeta")]), false);
  assert.equal(s.writes, 0);
});

const shown = async (s: { key: string }) => {
  invalidateUserAddons();
  const rows = await cachedUserAddons(s.key);
  await settle();
  return names(rows);
};
const here = () => loadInstalled().map((a) => a.id);

test("SYNC: an add from another device is only made here", async () => {
  const s = pretendStremio(["cinemeta", "one"]);
  await installFromUrl(address("new"), { newInstance: true, fromSync: true });
  await shown(s);
  assert.equal(s.writes, 0);
  assert.deepEqual(here(), ["new"]);
});

test("SYNC: false removals from an older app leave the account alone, also after later changes", async () => {
  const s = pretendStremio(["cinemeta"]);
  for (const id of ["a", "b"]) await installFromUrl(address(id));
  s.writes = 0;
  for (const id of ["a", "b"]) await uninstallAddon(id, address(id), { fromSync: true });
  assert.deepEqual(here(), []);
  assert.deepEqual(await shown(s), ["cinemeta"]);
  assert.equal(s.writes, 0);
  await installFromUrl(address("mine"));
  assert.deepEqual(names(s.rows), ["cinemeta", "a", "b", "mine"]);
  assert.deepEqual(await shown(s), ["cinemeta", "mine"]);
});

test("SYNC: an add-on hidden by a removal shows again once put back, here or in the account", async () => {
  const s = pretendStremio(["cinemeta"]);
  for (const id of ["a", "b"]) await installFromUrl(address(id));
  for (const id of ["a", "b"]) await uninstallAddon(id, address(id), { fromSync: true });
  await installFromUrl(address("a"), { newInstance: true, fromSync: true });
  assert.deepEqual(await shown(s), ["cinemeta", "a"]);
  // The device where it was taken off tells the account, and later it is added there again.
  s.accounts[s.key] = [row("cinemeta"), row("a")];
  await shown(s);
  s.accounts[s.key].push(row("b"));
  assert.deepEqual(await shown(s), ["cinemeta", "a", "b"]);
});

test("SYNC: one profile's hidden add-on still shows in another profile of the same account", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installFromUrl(address("a"));
  await uninstallAddon("a", address("a"), { fromSync: true });
  assert.deepEqual(names(await cachedUserAddons(s.key)), ["cinemeta"]);
  signIn(s.key, "kim");
  assert.deepEqual(names(await cachedUserAddons(s.key)), ["cinemeta", "a"]);
});

test("SYNC: put back on another device, a removal that waited here is not sent any more", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installFromUrl(address("a"));
  s.onRead = () => json({}, 503);
  await uninstallAddon("a", address("a"));
  await installFromUrl(address("a"), { newInstance: true, fromSync: true });
  s.onRead = null;
  await installFromUrl(address("mine"));
  assert.deepEqual(names(s.rows), ["cinemeta", "a", "mine"]);
});

test("REPLACE: a person's new address takes the old one's place in one write", async () => {
  const s = pretendStremio(["cinemeta"]);
  await installFromUrl(address("tor-key1"));
  await installFromUrl(address("last"));
  s.writes = 0;
  await installFromUrl(address("tor-key2"), { replaceUrl: address("tor-key1") });
  assert.equal(s.writes, 1);
  assert.deepEqual(
    s.rows.map((r) => r.transportUrl),
    [address("cinemeta"), address("tor-key2"), address("last")],
  );
});
