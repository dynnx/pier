import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { removeInTurn } from "../src/lib/addons-store/bulk-remove.ts";
import * as books from "../src/lib/ebook/extensions.ts";
import * as manga from "../src/lib/manga/plugins/store.ts";
import * as mangayomi from "../src/lib/manga/sources/mangayomi/store.ts";
import { ebookKind } from "../src/lib/plugins/kinds/ebook.ts";
import { mangaKind } from "../src/lib/plugins/kinds/manga.ts";
import { streamKind } from "../src/lib/plugins/kinds/stream.ts";
import * as streams from "../src/lib/streams/plugins/store.ts";
import * as sites from "../src/lib/video-sites/store.ts";

const LIST = "https://list.example/index.json";
const plugin = (id: string) =>
  ({ id, name: id, repoUrl: LIST, source: "", enabled: true }) as never;

async function fill() {
  for (const id of ["s1", "s2", "s3"]) await streams.saveStreamPlugin(plugin(id));
  await manga.savePlugin(plugin("m1"));
  await manga.savePlugin(plugin("m2"));
  await mangayomi.saveMangayomiSource(plugin("my-1"));
  await books.restoreEBookExtensions([plugin("b1"), plugin("b2")], []);
  await sites.saveSite({ id: "v1", script: "", settings: {} } as never);
  await sites.saveSite({ id: "v2", script: "", settings: {} } as never);
}
/** Read from the disk, not from what is held in memory. */
async function stored() {
  await books.loadEBookExtensions();
  const lists = [
    await streams.loadInstalledStreamPlugins(),
    await manga.loadInstalledPlugins(),
    await mangayomi.loadMangayomiSources(),
    books.installedEBookPlugins(),
    await sites.loadSites(),
  ] as { id: string }[][];
  return lists.flat().map((one) => one.id);
}
const several = {
  s1: () => streamKind.uninstall("s1"),
  s3: () => streamKind.uninstall("s3"),
  m1: () => mangaKind.uninstall("m1"),
  "my-1": () => mangaKind.uninstall("my-1"),
  b1: () => ebookKind.uninstall("b1"),
  v1: () => sites.removeSite("v1"),
};
const run = () => removeInTurn(Object.entries(several).map(([key, remove]) => ({ key, remove })));

test("extensions, books and sites of every kind go together, and only those", async () => {
  await fill();
  assert.deepEqual((await run())!.removed, Object.keys(several));
  assert.deepEqual(await stored(), ["s2", "m2", "b2", "v2"]);
});

test("one that another device took off meanwhile is no failure", async () => {
  assert.deepEqual(await run(), { removed: Object.keys(several), failed: [], left: [] });
  assert.deepEqual(await stored(), ["s2", "m2", "b2", "v2"]);
});

test("a list goes with what came from it and leaves the rest", async () => {
  await streams.saveStreamPlugin({ ...(plugin("own") as object), repoUrl: "" } as never);
  await streams.saveStreamRepoRecord({ url: LIST, name: "List", entries: [] } as never);
  await removeInTurn([{ key: "list", remove: () => streamKind.removeRepo(LIST) }]);
  assert.deepEqual(await stored(), ["own", "m2", "b2", "v2"]);
  assert.deepEqual(await streams.loadStreamRepoRecords(), []);
});
