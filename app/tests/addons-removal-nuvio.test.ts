import assert from "node:assert/strict";
import test from "node:test";
import { removeInTurn } from "../src/lib/addons-store/bulk-remove.ts";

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
let atNuvio: Array<{
  url: string;
  name: string;
  enabled: boolean;
  sort_order: number;
}> = [];
let manifests: string[] = [];
let edition = "first";
let broken = false;
let nuvioDown: (url: string, init?: RequestInit) => boolean = () => false;
const answer = (data: unknown, status = 200) => Response.json(data as object, { status });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (nuvioDown(url, init)) return answer({}, 503);
  if (url.includes("/rest/v1/addons")) {
    if (init?.method === "DELETE") {
      atNuvio = atNuvio.filter((a) => !url.includes(encodeURIComponent(a.url)));
      return answer([]);
    }
    return answer(atNuvio);
  }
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
  atNuvio = [A, B].map((url, i) => ({
    url,
    name: `Add-on ${i}`,
    enabled: true,
    sort_order: i,
  }));
  manifests = [];
  edition = "first";
  broken = false;
});

const urls = (list: Array<{ transportUrl: string }>) => list.map((a) => a.transportUrl);

const u = (n: string) => `https://${n}.example/manifest.json`;
const fill = (...n: string[]) => {
  atNuvio = n.map((name, i) => ({
    url: u(name),
    name,
    enabled: true,
    sort_order: i,
  }));
};
const names = () => atNuvio.map((a) => a.name);
const drop = (n: string) => ({
  key: n,
  remove: () => store.uninstallAddon(n, u(n), { oneOfSeveral: true }),
});
const shown = async () =>
  (await store.fetchInstalledAddons()).map((a) => a.transportUrl.split("//")[1].split(".")[0]);

test("NUVIO several go, the rest stay in their order", async () => {
  fill("a", "b", "c", "d", "e");
  await shown();
  const r = await removeInTurn(["a", "c", "d"].map(drop), store.sendRemovals);
  assert.deepEqual(
    [r!.removed, names(), await shown()],
    [
      ["a", "c", "d"],
      ["b", "e"],
      ["b", "e"],
    ],
  );
});
test("NUVIO goes down in the middle: what stays isn't called deleted", async () => {
  fill("a", "b", "c", "d");
  await shown();
  let n = 0;
  nuvioDown = (url) => /addons/.test(url) && names().length <= 2 && ++n > 0;
  const r = await removeInTurn(["a", "b", "c"].map(drop), store.sendRemovals);
  assert.deepEqual(await shown(), ["b", "c", "d"], "still on the list while Nuvio is away");
  nuvioDown = () => false;
  const after = await shown();
  for (const id of r!.removed)
    assert.ok(!names().includes(id), `${id} is said to be deleted and is still there`);
  assert.deepEqual([r!.removed, r!.failed.map((f) => f.key)], [["a"], ["b", "c"]]);
  assert.deepEqual(after, ["c", "d"]);
  assert.deepEqual((await removeInTurn([drop("c")]))!.removed, ["c"], "tried again");
  assert.deepEqual([names(), await shown()], [["d"], ["d"]]);
});
test("NUVIO two whose addresses end alike", async () => {
  fill("a", "b");
  atNuvio.push({
    url: "https://proxy.example/https://a.example/manifest.json",
    name: "proxied",
    enabled: true,
    sort_order: 2,
  });
  await removeInTurn([drop("a")], store.sendRemovals);
  assert.deepEqual(names(), ["b", "proxied"]);
});
test("NUVIO the last one: gone is gone", async () => {
  fill("a");
  await shown();
  assert.deepEqual((await removeInTurn([drop("a")]))!.removed, ["a"]);
  assert.deepEqual([names(), await shown()], [[], []]);
});
test("NUVIO took the row and then gave no list: it counts as gone only when that is known", async () => {
  fill("a", "b");
  await shown();
  nuvioDown = (url, init) => url.includes("/rest/v1/addons") && init?.method !== "DELETE";
  const r = await removeInTurn([drop("a")]);
  nuvioDown = () => false;
  assert.deepEqual([r!.removed, r!.failed.length, await shown()], [[], 1, ["b"]]);
});
test("NUVIO signed out: one kept on this device goes", async () => {
  saveNuvioState({
    activeProfileIndex: 1,
    session: null,
    profiles: [],
    lastSyncedAt: null,
  });
  await store.installFromUrl(u("a"));
  assert.deepEqual((await removeInTurn([drop("a")]))!.removed, ["a"]);
  assert.deepEqual(store.loadInstalled(), []);
});
test("NUVIO away, and the add-on is in the Stremio account shown beside it: the reason is that account", async () => {
  fill("b");
  await shown();
  nuvioDown = (url) => /addons/.test(url);
  await assert.rejects(store.uninstallAddon("a", u("a"), { elsewhere: true }), /another account/);
  nuvioDown = () => false;
  assert.deepEqual(names(), ["b"]);
});
