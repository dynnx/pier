import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "./helpers/picker-dom.tsx";
import "./_indexeddb-stub.ts";
import type { Addon } from "../src/lib/addons.ts";

/** The account, and everything that is written to it. */
let account: Addon[] = [];
const written: string[][] = [];
globalThis.fetch = (async (asked: unknown, init?: { body?: string }) => {
  const address = String(asked);
  if (address.endsWith("addonCollectionGet")) return Response.json({ result: { addons: account } });
  if (address.endsWith("addonCollectionSet")) {
    account = JSON.parse(init!.body!).addons;
    written.push(account.map((one) => one.transportUrl));
    return Response.json({ result: { success: true } });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;

const order = await import("../src/lib/addons-store/whole-order.ts");
const { inWholeOrder, loadWholeOrder, partPlace, readOrder, saveShownOrder, saveWholeOrder } =
  order;
const { stremioPlace } = order;
const { saveDisplayOrder, saveCollectionOrder } =
  await import("../src/lib/addons-store/reorder.ts");
const { gatherContext } = await import("../src/lib/auto-download/context.ts");
const { gatherSubtitleAddons } = await import("../src/lib/subtitles/addon-source.ts");
const { gatherCatalogAddons, invalidateUserAddons } = await import("../src/lib/addons.ts");
const { listMangaSources } = await import("../src/lib/manga/sources.ts");
const { addEBookCatalog, addEBookGutendex } = await import("../src/lib/ebook/sources.ts");
const { listEBookProviders } = await import("../src/lib/ebook/providers.ts");
const { resolveAddonRanks } = await import("../src/lib/streams/addon-priority.ts");
const { joinMore } = await import("../src/lib/backup-join-more.ts");
const store = await import("../src/lib/addon-store.ts");
const streams = await import("../src/lib/streams/plugins/store.ts");
const { setStreamPluginEnabled } = await import("../src/lib/streams/plugins/install.ts");
const manga = await import("../src/lib/manga/plugins/store.ts");
const mangayomi = await import("../src/lib/manga/sources/mangayomi/store.ts");
const books = await import("../src/lib/ebook/extensions.ts");
const sites = await import("../src/lib/video-sites/store.ts");

const url = (name: string) => `https://${name}.example/manifest.json`;
const stremio = (name: string): Addon =>
  ({
    transportUrl: url(name),
    manifest: {
      id: name,
      name,
      version: "1",
      types: ["movie"],
      resources: ["stream", "subtitles", "catalog"],
      catalogs: [{ type: "movie", id: "all", name: "All" }],
    },
  }) as Addon;
const plugin = (id: string, more: object = {}) =>
  ({
    id,
    entryId: id,
    name: id,
    repoUrl: "https://list.example/index.json",
    repoName: "List",
    format: "provider-script",
    code: "",
    source: "",
    hash: id,
    enabled: true,
    listed: true,
    types: ["movie"],
    idPrefixes: [],
    lang: [],
    settingsValues: {},
    installedAt: 1,
    ...more,
  }) as never;

const place = {
  one: stremioPlace(url("one")).key,
  two: stremioPlace(url("two")).key,
  three: stremioPlace(url("three")).key,
  s1: partPlace("stream", "s1").key,
  s2: partPlace("stream", "s2").key,
};
const names = (list: Addon[]) => list.map((one) => one.manifest.name);
const asked = async () => names((await gatherContext()).addons);

for (const id of ["s1", "s2"]) await streams.saveStreamPlugin(plugin(id));
for (const id of ["m1", "m2"]) await manga.savePlugin(plugin(id));
await mangayomi.saveMangayomiSource(plugin("my"));
await books.restoreEBookExtensions([plugin("b1"), plugin("b2")], []);
await sites.saveSite({ id: "v1", script: "", settings: {}, addedAt: 1 } as never);
await sites.saveSite({ id: "v2", script: "", settings: {}, addedAt: 2 } as never);

beforeEach(async () => {
  localStorage.clear();
  written.length = 0;
  account = [];
  invalidateUserAddons();
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "default", profiles: [{ id: "default", isPrimary: true }] }),
  );
  localStorage.setItem("harbor.settings.shared", JSON.stringify({ pluginsBackground: true }));
  localStorage.setItem(
    "harbor.installed-addons.default",
    JSON.stringify(
      ["one", "two", "three"].map((name) => ({
        id: name,
        transportUrl: url(name),
        installedAt: 1,
        manifest: stremio(name).manifest,
      })),
    ),
  );
  saveWholeOrder([partPlace("stream", "nobody").key]);
  saveWholeOrder([]);
});

test("without a new order everything is asked in the order of before", async () => {
  assert.deepEqual(await asked(), ["one", "two", "three", "s1", "s2"]);
  assert.deepEqual(loadWholeOrder(), []);
});

test("a script put above a Stremio add-on is asked before it", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  assert.deepEqual(await asked(), ["s2", "one", "s1", "two", "three"]);
});

test("a stream priority set in Settings still wins", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  const { addons } = await gatherContext();
  const rank = resolveAddonRanks(addons, [{ key: "three", name: "three" } as never])!;
  const ranked = [...addons].sort(
    (a, b) => rank(addons.indexOf(a), a) - rank(addons.indexOf(b), b),
  );
  assert.deepEqual(names(ranked), ["three", "s2", "one", "s1", "two"]);
});

test("moving the Stremio ones elsewhere keeps the scripts between them", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  saveDisplayOrder(["three", "two", "one"].map(url));
  assert.deepEqual(await asked(), ["s2", "three", "s1", "two", "one"]);
});

test("a new one goes to the end, a removed one drops out and comes back to its place", () => {
  const at = (id: string) => partPlace("manga", id);
  saveShownOrder(["c", "a", "b"].map((id) => at(id).key));
  assert.deepEqual(inWholeOrder(["a", "b", "c", "new"], at), ["c", "a", "b", "new"]);
  assert.deepEqual(inWholeOrder(["a", "c"], at), ["c", "a"]);
  // Moved while c is away.
  saveShownOrder(["b", "a"].map((id) => at(id).key));
  assert.deepEqual(inWholeOrder(["a", "b", "c"], at), ["c", "b", "a"]);
});

test("one without a place keeps its spot", () => {
  saveShownOrder(["b", "a"].map((id) => partPlace("manga", id).key));
  assert.deepEqual(
    inWholeOrder(["server", "a", "b"], (id) => (id === "server" ? null : partPlace("manga", id))),
    ["server", "b", "a"],
  );
});

test("a Stremio add-on new on the account stands behind the one before it there", () => {
  const at = (id: string) => (id.startsWith("s") ? partPlace("stream", id) : stremioPlace(url(id)));
  saveShownOrder([place.one, place.s1, place.two]);
  assert.deepEqual(inWholeOrder(["one", "new", "two", "s1"], at), ["one", "new", "s1", "two"]);
  assert.deepEqual(inWholeOrder(["new", "one", "two", "s1"], at), ["new", "one", "s1", "two"]);
});

test("one that is turned off keeps its place", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  await setStreamPluginEnabled("s1", false);
  assert.deepEqual(await asked(), ["s2", "one", "two", "three"]);
  await setStreamPluginEnabled("s1", true);
  assert.deepEqual(await asked(), ["s2", "one", "s1", "two", "three"]);
});

test("a Stremio add-on set up anew keeps its place", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  order.replaceInWholeOrder([url("two")], url("two-b"));
  assert.equal(loadWholeOrder()[3], stremioPlace(url("two-b")).key);
});

test("the account gets its own add-ons in their new order and nothing else", async () => {
  account = [stremio("one"), stremio("two")];
  saveShownOrder([place.s2, place.two, place.s1, place.one]);
  const done = await saveCollectionOrder("key", account, [account[1]!, account[0]!], false);
  assert.ok(done.ok);
  assert.deepEqual(written, [[url("two"), url("one")]]);
});

test("subtitles and rows follow the order of account and device together", async () => {
  account = [stremio("one"), stremio("two")];
  const lists = async () => [
    names(await gatherSubtitleAddons("key")),
    names(await gatherCatalogAddons("key")),
  ];
  assert.deepEqual(await lists(), [
    ["one", "two", "three"],
    ["one", "two", "three"],
  ]);
  saveDisplayOrder(["three", "one", "two"].map(url));
  saveShownOrder([place.three, place.one, place.two]);
  assert.deepEqual(await lists(), [
    ["three", "one", "two"],
    ["three", "one", "two"],
  ]);
});

test("manga sources are asked in the new order at once", () => {
  const ids = () => listMangaSources().map((one) => one.id);
  assert.deepEqual(ids(), ["all", "m1", "m2", "my"]);
  saveShownOrder(["my", "m2", "m1"].map((id) => partPlace("manga", id).key));
  assert.deepEqual(ids(), ["all", "my", "m2", "m1"]);
});

test("book sources are asked in the new order", async () => {
  addEBookGutendex();
  addEBookCatalog("archive");
  const kinds = async () => (await listEBookProviders()).map((one) => one.name);
  const before = await kinds();
  assert.deepEqual(before.slice(-2), ["b1", "b2"]);
  saveShownOrder([
    partPlace("ebook", "b2").key,
    partPlace("free", "archive").key,
    partPlace("ebook", "b1").key,
    partPlace("free", "gutendex").key,
  ]);
  const [all, gutenberg, archive] = before;
  assert.deepEqual(await kinds(), [all, "b2", archive, "b1", gutenberg]);
});

test("video sites stand in the new order, and the list stays the same one in between", () => {
  const ids = () => sites.sitesSync().map((one) => one.id);
  let told = 0;
  const stop = sites.subscribeSites(() => (told += 1));
  assert.deepEqual(ids(), ["v1", "v2"]);
  saveShownOrder(["v2", "v1"].map((id) => partPlace("site", id).key));
  assert.deepEqual(ids(), ["v2", "v1"]);
  assert.ok(told > 0);
  assert.equal(sites.sitesSync(), sites.sitesSync());
  stop();
});

test("only keys are kept, whatever comes in", () => {
  assert.equal(readOrder({ a: 1 }), null);
  assert.deepEqual(readOrder([place.one, "https://secret.example/token", 4, place.one]), [
    place.one,
  ]);
  localStorage.setItem("harbor.addonOrder.all.default", "{broken");
  assert.deepEqual(loadWholeOrder(), []);
});

test("each profile has its own", () => {
  saveWholeOrder([place.one], "alex");
  assert.deepEqual([loadWholeOrder(), loadWholeOrder("alex")], [[], [place.one]]);
});

test("a backup that is joined keeps the order here and adds what it lacks", () => {
  const key = "harbor.addonOrder.all.default";
  const data = { [key]: JSON.stringify([place.two, place.one]) };
  joinMore(data, (asked) => (asked === key ? JSON.stringify([place.s1, place.one]) : null));
  assert.deepEqual(JSON.parse(data[key]!), [place.s1, place.one, place.two]);
});

test("setting an add-on up again through the app keeps its place", async () => {
  saveShownOrder([place.s2, place.one, place.s1, place.two, place.three]);
  const before = globalThis.fetch;
  globalThis.fetch = (async () => Response.json(stremio("two").manifest)) as typeof fetch;
  await store.installFromUrl(url("two-b"), { replaceUrl: url("two"), fromSync: true });
  globalThis.fetch = before;
  assert.deepEqual(await asked(), ["s2", "one", "s1", "two", "three"]);
});
