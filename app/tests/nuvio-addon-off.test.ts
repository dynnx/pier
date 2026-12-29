import assert from "node:assert/strict";
import test from "node:test";

// BUG 454: an add-on switched off in a Nuvio account disappeared, so it could never be
// switched on again. BUG 456: an add-on that changed kept its old rows for good.
const mockStorage = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => mockStorage.get(key) ?? null,
  setItem: (key: string, val: string) => {
    mockStorage.set(key, String(val));
  },
  removeItem: (key: string) => {
    mockStorage.delete(key);
  },
  clear: () => {
    mockStorage.clear();
  },
  key: (i: number) => Array.from(mockStorage.keys())[i] ?? null,
  get length() {
    return mockStorage.size;
  },
} as unknown as Storage;

if (typeof window === "undefined") {
  const listeners = new Map<string, Set<(e: any) => void>>();
  (globalThis as any).window = {
    addEventListener: (type: string, cb: any) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener: (type: string, cb: any) => {
      listeners.get(type)?.delete(cb);
    },
    dispatchEvent: (e: any) => {
      const set = listeners.get(e.type);
      if (set) {
        for (const cb of set) cb(e);
      }
      return true;
    },
  };
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, opts?: any) {
      this.type = type;
      this.detail = opts?.detail;
    }
  };
  (globalThis as any).Event = class Event {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  };
}

const A = "https://addon-a.example/manifest.json";
const B = "https://addon-b.example/manifest.json";
const tick = () => new Promise((r) => setTimeout(r, 20));
let atNuvio: Array<{ url: string; name: string; enabled: boolean; sort_order: number }> = [];
let manifests: string[] = [];
let edition = "first";
let broken = false;
const answer = (data: unknown, status = 200) => Response.json(data as object, { status });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/rest/v1/addons")) return answer(atNuvio);
  if (url.includes("sync_push_addons")) {
    atNuvio = JSON.parse(String(init?.body)).p_addons;
    return answer({});
  }
  if (url.endsWith("/manifest.json")) {
    manifests.push(url);
    if (broken) return answer({}, 500);
    return answer({
      id: url,
      name: edition,
      version: "1.0.0",
      resources: ["stream"],
      types: ["movie"],
      catalogs: [],
    });
  }
  return answer([]);
}) as typeof fetch;

const { saveNuvioState } = await import("@/lib/nuvio/nuvio-client");
const { ACCOUNT_PROVIDER_KEY } = await import("@/lib/active-profile-id");
const { fetchNuvioAddons, NUVIO_MANIFEST_TIMES_KEY } = await import("@/lib/nuvio/nuvio-sync");
const store = await import("@/lib/addon-store");

test.afterEach(() => test.mock.restoreAll());
test.beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  saveNuvioState({
    activeProfileIndex: 1,
    session: {
      access_token: "mock-valid-token",
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: "mock-refresh",
      user: { id: "user-1", email: "test@example.com" } as any,
    },
    profiles: [
      {
        id: "p2",
        user_id: "user-1",
        profile_index: 2,
        name: "Independent Profile",
        avatar_color_hex: "#1E88E5",
        uses_primary_addons: false,
      },
      {
        id: "p1",
        user_id: "user-1",
        profile_index: 1,
        name: "Primary Profile",
        avatar_color_hex: "#1E88E5",
        uses_primary_addons: false,
      },
    ],
    lastSyncedAt: Date.now(),
  });
  atNuvio = [A, B].map((url, i) => ({ url, name: `Add-on ${i}`, enabled: true, sort_order: i }));
  manifests = [];
  edition = "first";
  broken = false;
});

const urls = (list: Array<{ transportUrl: string }>) => list.map((a) => a.transportUrl);

test("switched off, it stays under Installed and gives no rows or streams", async () => {
  await fetchNuvioAddons();
  store.setAddonEnabled(A, false);
  await tick();
  assert.equal(atNuvio[0].enabled, false);
  assert.deepEqual(urls(await store.fetchInstalledAddons()), [A, B]);
  assert.deepEqual(urls(await fetchNuvioAddons()), [B]);
  assert.deepEqual(urls(store.filterEnabled(await store.fetchInstalledAddons())), [B]);

  store.setAddonEnabled(A, true);
  assert.equal(store.isAddonEnabled(A), true);
  await tick();
  assert.deepEqual(urls(await fetchNuvioAddons()), [A, B]);
});

test("switched off on another device, it shows as off here and comes back from there", async () => {
  atNuvio[0].enabled = false;
  assert.deepEqual(urls(await store.fetchInstalledAddons()), [A, B]);
  assert.equal(store.isAddonEnabled(A), false);
  assert.deepEqual([...store.loadDisabledAddons()], [], "not written down as this device's own");
  atNuvio[0].enabled = true;
  await store.fetchInstalledAddons();
  assert.equal(store.isAddonEnabled(A), true);
});

test("the off switch of a Nuvio account says nothing about a Stremio one", async () => {
  atNuvio[0].enabled = false;
  await store.fetchInstalledAddons();
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "stremio");
  assert.equal(store.isAddonEnabled(A), true);
});

test("installing it again switches it on", async () => {
  await fetchNuvioAddons();
  store.setAddonEnabled(A, false);
  await tick();
  await store.installFromUrl(A);
  assert.equal(store.isAddonEnabled(A), true);
  assert.deepEqual(urls(store.filterEnabled(await store.fetchInstalledAddons())), [A, B]);
});

test("one that is off is not waited for when streams are looked up", async () => {
  atNuvio[0].enabled = false;
  await fetchNuvioAddons();
  assert.deepEqual(manifests, [B]);
});

const names = async () => (await fetchNuvioAddons()).map((a) => a.manifest.name);
const TIMES = NUVIO_MANIFEST_TIMES_KEY;
let old = 0;
const makeOld = () => {
  // Every case is a day later, for what is only remembered while Pier runs as well.
  old += 2;
  const at = Date.now() + old * 86_400_000;
  test.mock.method(Date, "now", () => at);
};

test("a changed add-on is asked again after a day, and only then", async () => {
  let told = 0;
  window.addEventListener("harbor:nuvio-addons-changed", () => told++);
  assert.deepEqual(await names(), ["first", "first"]);
  edition = "second";
  await names();
  await tick();
  assert.equal(manifests.length, 2, "not while the saved one is new");

  makeOld();
  assert.deepEqual(await names(), ["first", "first"], "the saved one is shown at once");
  await tick();
  assert.ok(told > 0, "the rows are told");
  assert.deepEqual(await names(), ["second", "second"]);
  await tick();
  assert.equal(manifests.length, 4);
});

test("an add-on that does not answer keeps its saved rows", async () => {
  await names();
  broken = true;
  makeOld();
  await names();
  await tick();
  assert.deepEqual(await names(), ["first", "first"]);
  await tick();
  assert.equal(manifests.length, 4, "and is not asked over and over");
});

test("one saved by an older Pier, without a time, is asked again", async () => {
  await names();
  localStorage.removeItem(TIMES);
  makeOld();
  edition = "second";
  await names();
  await tick();
  assert.deepEqual(await names(), ["second", "second"]);
});

test("installing it again takes its new rows at once", async () => {
  await names();
  edition = "second";
  await store.installFromUrl(A);
  assert.deepEqual(await names(), ["second", "first"]);
});
