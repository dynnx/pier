// What other devices change about the add-ons is carried out on this device only: nothing of it is
// written to the Stremio account. (Cases by the Stremio tester, branch test-swarm-2-wipe.)
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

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

const { installFromUrl, uninstallAddon, loadInstalled } =
  await import("../src/lib/addon-store.ts");
const { cachedUserAddons, invalidateUserAddons } = await import("../src/lib/addons.ts");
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

// The real code that carries out what other devices send, cut out of the hook it lives in.
const hook = readFileSync(
  fileURLToPath(new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url)),
  "utf8",
);
const cut = (from: string, to: string) => {
  const start = hook.indexOf(from);
  const end = hook.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} is no longer there`);
  return hook.slice(start, end);
};
const made = fileURLToPath(new URL("./_synced-addons-device-only.tmp.ts", import.meta.url));
const imports = hook
  .match(/import \{[^}]*\} from "[^"]+";/g)!
  .filter((line) => /addon-store"|installed-order"|active-profile-id"|vault-lines"|in-turn"/.test(line));
const again = hook.match(/const (ADDON_TRY_AGAIN|PLACING_MAX)_MS[^;]*;/g)!.join("\n");
writeFileSync(
  made,
  [
    "// @ts-nocheck",
    ...imports,
    again,
    cut("const BUILT_IN_ADDONS", "/** Keeps the choices made here"),
    "export " + cut("function createAddonPlacer", "/** One book for each profile"),
  ].join("\n"),
);
const { createAddonPlacer } = await import("./_synced-addons-device-only.tmp.ts" as string).finally(() =>
  rmSync(made),
);
const { addonKey } = await import("../src/lib/tv-link/vault-lines.ts");

const settle = () => new Promise((r) => setTimeout(r, 60));
const placer = () => createAddonPlacer({ pid: () => "me" }, () => {});
const gone = (...ids: string[]) => Object.fromEntries(ids.map((id) => [addonKey(address(id)), null]));
const here = () => loadInstalled().map((a) => a.id);
const four = ["a", "b", "c", "d"];

async function withFour() {
  const s = pretendStremio(["cinemeta"]);
  for (const id of four) await installFromUrl(address(id));
  assert.deepEqual(names(s.rows), ["cinemeta", ...four]);
  s.writes = 0;
  return s;
}

test("OLD PIER: an Apple TV on 1.6.0 says everything was removed: the account keeps it", async () => {
  const s = await withFour();
  placer().place(gone(...four));
  await settle();
  assert.deepEqual(here(), []);
  assert.equal(s.writes, 0);
  assert.deepEqual(names(s.rows), ["cinemeta", ...four]);
});

test("OLD PIER: and an add after that keeps all the others", async () => {
  const s = await withFour();
  placer().place(gone(...four));
  await settle();
  await installFromUrl(address("p"));
  assert.deepEqual(names(s.rows), ["cinemeta", ...four, "p"]);
});

test("OLD PIER: also when the account couldn't be read at that moment", async () => {
  const s = await withFour();
  s.onRead = () => json({}, 503);
  placer().place(gone(...four));
  await settle();
  s.onRead = null;
  events.dispatchEvent(new Event("online"));
  await settle();
  invalidateUserAddons();
  await cachedUserAddons(s.key);
  await settle();
  assert.deepEqual(names(s.rows), ["cinemeta", ...four]);
});

test("SYNC: an add, a new order and a replaced address write nothing either", async () => {
  const s = await withFour();
  const value = (id: string, n: number) => ({ [addonKey(address(id))]: { url: address(id), n } });
  placer().place({ ...gone("a"), ...value("a-key2", 2), ...value("d", 0), ...value("new", 1) });
  await settle();
  assert.deepEqual(new Set(here()), new Set(["b", "c", "d", "new", "a"]));
  assert.equal(s.writes, 0);
  assert.deepEqual(names(s.rows), ["cinemeta", ...four]);
});

test("SYNC: a removal from the iPhone stays off here over four rounds and is written nowhere", async () => {
  const s = await withFour();
  const p = placer();
  for (let i = 0; i < 4; i++) {
    p.place(gone("a"));
    await settle();
    invalidateUserAddons();
    await cachedUserAddons(s.key);
    await settle();
    assert.ok(!p.read()!.some((x: { url: string }) => x.url === address("a")), `round ${i}`);
  }
  assert.equal(s.writes, 0);
  assert.deepEqual(names(s.rows), ["cinemeta", ...four]);
});

test("OWN: a removal made here that had to wait still goes, and only that one", async () => {
  const s = await withFour();
  s.onRead = () => json({}, 503);
  await uninstallAddon("b", address("b"));
  s.onRead = null;
  events.dispatchEvent(new Event("online"));
  await settle();
  assert.deepEqual(names(s.rows), ["cinemeta", "a", "c", "d"]);
});
