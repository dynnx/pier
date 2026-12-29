import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { PROFILES_KEY } from "../src/lib/settings/profile-store.ts";

// Stremio is only asked from a page.
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { location: { hostname: "app.test" } }),
});

// BUG 448: a search after a failed read, or in another profile, went on with the wrong add-ons.
let online = false;
let asked = 0;
const addon = (id: string) => ({
  transportUrl: `https://${id}.example/manifest.json`,
  manifest: {
    id,
    name: id,
    version: "1.0.0",
    types: ["movie"],
    resources: ["catalog"],
    catalogs: [{ type: "movie", id: "all", name: "All", extra: [{ name: "search" }] }],
  },
});
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  if (!online) throw new TypeError("no internet");
  if (url.href.includes("addonCollectionGet")) {
    asked += 1;
    return Response.json({ result: { addons: [addon("account")] } });
  }
  return Response.json(addon(url.hostname.split(".")[0]).manifest);
}) as typeof fetch;

const { createSearchAddons } = await import("../src/lib/search-addon-list.ts");
const { installFromUrl } = await import("../src/lib/addon-store.ts");

const open = (activeId: string) =>
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ activeId, profiles: [{ id: "ann", isPrimary: true }, { id: "bo" }] }),
  );
const names = async (list: ReturnType<typeof createSearchAddons>, key: string | null = null) =>
  (await list.get(key)).map((a) => a.manifest.id);

test("a list that couldn't be read is read again at the next search", async () => {
  open("ann");
  const list = createSearchAddons();
  online = false;
  assert.deepEqual(await names(list, "key"), []);
  online = true;
  assert.deepEqual(await names(list, "key"), ["account"]);
  const before = asked;
  assert.deepEqual(await names(list, "key"), ["account"]);
  assert.equal(asked, before, "a whole list is kept");
});

test("after a switch the add-ons of the other profile are searched, also when a read was on its way", async () => {
  online = true;
  open("ann");
  await installFromUrl("https://hers.example/manifest.json");
  open("bo");
  await installFromUrl("https://his.example/manifest.json");
  const list = createSearchAddons();
  open("ann");
  assert.deepEqual(await names(list), ["hers"]);
  open("bo");
  list.drop();
  assert.deepEqual(await names(list), ["his"]);

  open("ann");
  list.drop();
  const late = list.get(null);
  open("bo");
  list.drop();
  await late;
  assert.deepEqual(await names(list), ["his"]);
});
