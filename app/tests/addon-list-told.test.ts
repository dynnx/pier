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

const {
  ADDON_LIST_SAVED,
  fetchInstalledAddons,
  installFromUrl,
  isAddonEnabled,
  loadInstalled,
  setAddonEnabled,
} = await import("../src/lib/addon-store.ts");

const FAST = "https://streams.example/fast/manifest.json";
const LARGE = "https://streams.example/large/manifest.json";

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  const name = url === FAST ? "Fast" : "Large";
  return new Response(
    JSON.stringify({ id: "streams", name, version: "1.0.0", resources: ["stream"], types: [] }),
    { headers: { "content-type": "application/json" } },
  );
}) as typeof fetch;

test("who is told about a new add-on list can read it at once", async () => {
  store.clear();
  const seen: string[][] = [];
  const look = () => seen.push(loadInstalled().map((addon) => addon.transportUrl));
  events.addEventListener(ADDON_LIST_SAVED, look);
  await installFromUrl(FAST);
  events.removeEventListener(ADDON_LIST_SAVED, look);
  assert.deepEqual(seen.at(-1), [FAST]);
});

test("who is told that an add-on was turned off sees it off", () => {
  store.clear();
  const seen: boolean[] = [];
  const look = () => seen.push(isAddonEnabled(FAST));
  events.addEventListener(ADDON_LIST_SAVED, look);
  setAddonEnabled(FAST, false);
  events.removeEventListener(ADDON_LIST_SAVED, look);
  assert.deepEqual(seen, [false]);
});

test("two copies of one add-on each keep their own description", async () => {
  store.clear();
  await installFromUrl(FAST);
  await installFromUrl(LARGE, { newInstance: true });
  // As they are kept when the storage was too full for the descriptions.
  const key = [...store.keys()].find((k) => k.startsWith("harbor.installed-addons"))!;
  const bare = loadInstalled().map(({ id, transportUrl, installedAt }) => ({
    id,
    transportUrl,
    installedAt,
  }));
  store.set(key, JSON.stringify(bare));
  await fetchInstalledAddons();
  assert.deepEqual(
    loadInstalled().map((addon) => [addon.transportUrl, addon.manifest?.name]),
    [
      [FAST, "Fast"],
      [LARGE, "Large"],
    ],
  );
});
