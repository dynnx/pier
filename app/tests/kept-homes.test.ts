// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { withoutKeys } from "../src/lib/backup-without-keys.ts";
import { resetHomeRows } from "../src/lib/home-customization.ts";
import { readKeptHomes, showKeptHome } from "../src/lib/kept-homes.ts";
import { restoreSettingsBackup } from "../src/lib/settings/backup-restore.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import {
  loadEffective,
  MIRROR_KEY,
  PROFILES_KEY,
  SHARED_KEY,
} from "../src/lib/settings/profile-store.ts";

const me = "p_ijkl_mnop";
const home = (...rows: string[]) => ({
  ...resetHomeRows(),
  tiles: rows.map((source, n) => ({
    id: `t${n}`,
    kind: "row" as const,
    size: "full" as const,
    source,
  })),
  tilesOn: true,
});
const mine = home("mine");
const theirs = home("file");
const text = (over: object) =>
  JSON.stringify({ ...DEFAULT, ...over, _savedAt: 10, _savedSource: SHARED_KEY });
function device(over: object): void {
  localStorage.clear();
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ activeId: me, profiles: [{ id: me, settingsLinked: true }] }),
  );
  localStorage.setItem(SHARED_KEY, text(over));
  localStorage.setItem(MIRROR_KEY, text(over));
}
const restore = (over: object) => restoreSettingsBackup({ [MIRROR_KEY]: text(over) });
const now = () => loadEffective(me, true);
const first = (rows: { tiles?: { source?: string }[] }) => rows.tiles?.[0]?.source;
const kept = () => now().keptHomes.map((one) => first(one.rows));

test("a restore shows the Home of the file and keeps the one made here, also the second time", async () => {
  device({ homeRows: mine });
  for (let turn = 0; turn < 2; turn++) {
    await restore({ homeRows: theirs });
    assert.equal(first(now().homeRows), "file");
    assert.deepEqual(kept(), ["mine"]);
  }
});

test("a normal Home with changes is kept as well", async () => {
  device({ homeRows: { ...resetHomeRows(), hidden: ["cw"] } });
  await restore({ homeRows: theirs });
  assert.deepEqual(
    now().keptHomes.map((one) => one.rows.hidden),
    [["cw"]],
  );
});

test("a file with an untouched Home, or none, leaves the one here on show", async () => {
  for (const file of [{}, { homeRows: undefined }]) {
    device({ homeRows: mine });
    await restore(file);
    assert.equal(first(now().homeRows), "mine");
    assert.deepEqual(kept(), []);
  }
});

test("nothing is kept of an untouched Home, or of the same one", async () => {
  for (const own of [{}, { homeRows: theirs }]) {
    device(own);
    await restore({ homeRows: theirs });
    assert.equal(first(now().homeRows), "file");
    assert.deepEqual(kept(), []);
  }
});

test("Homes kept here and in the file are all there afterwards", async () => {
  device({ homeRows: mine, keptHomes: [{ id: "a", at: 1, rows: home("older") }] });
  await restore({
    homeRows: theirs,
    keptHomes: [
      { id: "a", at: 1, rows: home("older") },
      { id: "b", at: 2, rows: home("another") },
    ],
  });
  assert.deepEqual(kept(), ["mine", "older", "another"]);
});

test("two kept Homes with the same id from two devices both stay", async () => {
  device({ keptHomes: [{ id: "a", at: 1, rows: home("here") }] });
  await restore({ keptHomes: [{ id: "a", at: 1, rows: home("there") }] });
  assert.deepEqual(kept(), ["here", "there"]);
  assert.equal(new Set(now().keptHomes.map((one) => one.id)).size, 2);
});

test("putting a kept Home back keeps the one that was on show", () => {
  const start = { homeRows: theirs, keptHomes: [{ id: "a", at: 1, rows: mine }] };
  const there = showKeptHome(start, "a", 5);
  assert.equal(first(there.homeRows), "mine");
  assert.deepEqual(
    there.keptHomes.map((one) => [first(one.rows), one.at]),
    [["file", 5]],
  );
  const back = showKeptHome(there, there.keptHomes[0].id, 6);
  assert.equal(first(back.homeRows), "file");
  assert.deepEqual(
    back.keptHomes.map((one) => first(one.rows)),
    ["mine"],
  );
  assert.deepEqual(showKeptHome(start, "nobody", 5), start);
  assert.deepEqual(
    showKeptHome({ homeRows: resetHomeRows(), keptHomes: start.keptHomes }, "a", 5).keptHomes,
    [],
  );
});

test("damaged entries are left out", () => {
  const good = { id: "a", at: 1, rows: mine };
  const saved = [null, "x", { id: "b" }, { id: "c", rows: [] }, { rows: mine }, good];
  assert.deepEqual(
    readKeptHomes(saved).map((one) => one.id),
    ["a"],
  );
  assert.deepEqual(readKeptHomes("x"), []);
});

test("a backup without keys has the kept Homes too, unless one holds an address", () => {
  const blob = (keptHomes: object[]) =>
    JSON.parse(withoutKeys({ [SHARED_KEY]: text({ keptHomes }) })[SHARED_KEY]);
  assert.equal(blob([{ id: "a", at: 1, rows: mine }]).keptHomes.length, 1);
  const source = { id: "s", title: "S", url: "https://addon.invalid/made-up-key/manifest.json" };
  const bad = { id: "b", at: 1, rows: { ...mine, customSources: [source] } };
  assert.doesNotMatch(JSON.stringify(blob([bad])), /made-up-key/);
});

test("two Homes that differ only in a tile of a newer app are both kept", () => {
  const clock = (zone: string) => [{ id: "n", kind: "clock", zone }];
  const saved = ["Paris", "Rome"].map((zone, i) => ({
    id: `h${i}`,
    at: i,
    rows: { ...mine, tiles: clock(zone), tilesOn: true },
  }));
  assert.equal(readKeptHomes(saved).length, 2);
});
