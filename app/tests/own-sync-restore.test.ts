import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { SyncItems } from "../src/lib/tv-link/sync";

let clock = 1_800_000_000_000;
Date.now = () => clock;
localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", name: "Me", isPrimary: true }] }),
);

const collections = await import("../src/lib/collections");
const { applyBackup, buildBackup } = await import("../src/lib/backup");
const { ownShelf } = await import("../src/lib/tv-link/own-store");
await collections.hydrateCollectionsFromDurable();

const file: SyncItems = {};
function round(): string[] {
  clock += 1000;
  const news = ownShelf.round(file, clock);
  Object.assign(file, news);
  return Object.keys(news);
}
const elsewhere = (id: string, name: string | null) => {
  clock += 1000;
  const items = [{ id: "tt6", type: "movie", name: "Rain", poster: "" }];
  file[`col|${id}`] = { at: clock, v: name === null ? null : { name, items } };
};
const here = () => {
  collections.resetCollectionsSessionCache();
  return collections.collectionsToSync()!.held.map(({ id }) => id);
};

test("a restore between collections that are held back brings back what was taken off, and only tells of that", async () => {
  console.warn = () => {};
  for (let n = 0; n < 24; n++) elsewhere(`old${n}`, "Rain");
  round();
  const backup = await buildBackup();
  for (let n = 0; n < 22; n++) elsewhere(`old${n}`, null);
  round();
  for (let n = 0; n < 22; n++) elsewhere(`new${n}`, "Fog");
  assert.deepEqual(round(), []);
  assert.equal(here().length, 46, "held back, with room for the new ones");

  clock += 5000;
  collections.deleteCollection("old23");
  assert.deepEqual(round(), ["col|old23"]);
  assert.equal(file["col|old23"].v, null);

  clock += 5000;
  await applyBackup(backup);
  assert.equal(here().length, 46, "the restore took nothing away");
  assert.ok(here().includes("old23"));
  assert.deepEqual(round(), ["col|old23"]);
  assert.ok(file["col|old23"].v);
  assert.equal(file["col|old0"].v, null, "nobody is overruled");
  assert.deepEqual(round(), []);
  assert.equal(here().length, 46);
});
