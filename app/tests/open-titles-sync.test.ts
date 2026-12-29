import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./_localstorage-stub.ts";
import * as shared from "../src/lib/cloud/settings-lines";
import { DEFAULT } from "../src/lib/settings/defaults";
import { parseStoredSettings } from "../src/lib/settings/load";
import type { Settings } from "../src/lib/settings/types";
import {
  emptyBook,
  look,
  merge,
  one,
  readBook,
  type Json,
  type SyncLine,
} from "../src/lib/tv-link/sync";

const NOW = 1_790_000_000_000;
const KEY = "set|web|openTitlesAs";
let now = NOW + 1000;
type Way = Settings["openTitlesAs"];

/** The line as it was while Pop-out was the start. */
const oldLine = (settings: () => Settings, update: (patch: Partial<Settings>) => void) =>
  one(
    KEY,
    "popout",
    () => settings().openTitlesAs,
    (value) => update({ openTitlesAs: (value ?? "popout") as Way }),
  );

/** A device whose settings go through the app's own save and load. `old` is a Pier from before. */
function device(way: Way | null = null, { old = false } = {}) {
  let saved = JSON.stringify(
    old
      ? {
          ...DEFAULT,
          openTitlesAs: way ?? "popout",
          openTitlesSaid: undefined,
          _openTitlesAsV2: undefined,
        }
      : { ...DEFAULT, openTitlesAs: way ?? "page", openTitlesSaid: way },
  );
  let book = emptyBook();
  let isOld = old;
  const knows = way !== null;
  const settings = (): Settings =>
    isOld ? (JSON.parse(saved) as Settings) : parseStoredSettings(saved).settings;
  const update = (patch: Partial<Settings>) =>
    void (saved = JSON.stringify({ ...settings(), ...patch }));
  const lines = (): SyncLine[] => [
    shared.settingsLine(settings, update),
    ...(!isOld
      ? shared.openTitlesLines(settings, update)
      : knows
        ? [oldLine(settings, update)]
        : []),
  ];
  return {
    way: () => settings().openTitlesAs,
    choose: (way: Way) => update({ openTitlesAs: way, ...(isOld ? {} : { openTitlesSaid: way }) }),
    update,
    items: () => book.items,
    look: (now: number) => look(book, lines(), now),
    upgrade: () => {
      isOld = false;
      book = readBook(JSON.stringify(book));
    },
    take: (from: { items: () => typeof book.items }, now: number) => {
      look(book, lines(), now);
      merge(book, lines(), structuredClone(from.items()), now);
    },
  };
}
type Device = ReturnType<typeof device>;
function meet(a: Device, b: Device, now: number) {
  a.look(now);
  b.take(a, now);
  a.take(b, now + 1);
}

test("the way titles open follows the account, there and back", () => {
  const mac = device();
  const pc = device();
  meet(mac, pc, NOW);
  assert.equal(mac.items()[KEY], undefined, "nobody chose anything, so nothing is sent");
  mac.choose("page");
  meet(mac, pc, NOW + 1000);
  assert.equal(pc.way(), "page");
  pc.choose("popout");
  meet(pc, mac, NOW + 2000);
  assert.equal(mac.way(), "popout");
});

test("the later of two choices made apart wins on both", () => {
  const mac = device();
  const pc = device();
  meet(mac, pc, NOW);
  mac.choose("page");
  mac.look(NOW + 1000);
  mac.choose("popout");
  mac.look(NOW + 2000);
  pc.choose("page");
  pc.look(NOW + 3000);
  meet(mac, pc, NOW + 4000);
  assert.deepEqual([mac.way(), pc.way()], ["page", "page"]);
});

test("an older Pier passes the choice on, and takes it over once it is updated", () => {
  const mac = device();
  const older = device(null, { old: true });
  const pc = device();
  meet(mac, older, NOW);
  mac.choose("page");
  meet(mac, older, NOW + 1000);
  older.look(NOW + 2000);
  assert.equal(older.way(), "popout");
  meet(older, pc, NOW + 3000);
  assert.equal(pc.way(), "page");
  older.upgrade();
  meet(older, mac, NOW + 4000);
  assert.deepEqual([older.way(), mac.way()], ["page", "page"]);
});

test("the change to full screen is no news, so it never undoes Pop-out chosen elsewhere", () => {
  const mac = device();
  const pc = device("popout", { old: true });
  meet(mac, pc, NOW);
  mac.choose("popout");
  meet(mac, pc, NOW + 1000);
  pc.upgrade();
  meet(pc, mac, NOW + 2000);
  assert.deepEqual([mac.way(), pc.way()], ["popout", "popout"]);
});

test("beside a Pier from before the change every choice still arrives", () => {
  const mac = device();
  const pc = device("popout", { old: true });
  meet(mac, pc, NOW);
  assert.deepEqual([mac.way(), pc.way()], ["page", "popout"], "each keeps its start");
  for (const [who, way] of [
    [mac, "page"],
    [pc, "popout"],
    [pc, "page"],
    [mac, "popout"],
  ] as const) {
    who.choose(way);
    for (let i = 1; i < 4; i++) meet(who, who === mac ? pc : mac, (now += 1000));
    assert.deepEqual([mac.way(), pc.way()], [way, way]);
  }
});

test("a way only a newer version knows changes nothing here", () => {
  const pc = device("page");
  const lines = shared.openTitlesLines(
    () => ({ ...DEFAULT }),
    (patch) => pc.update(patch),
  );
  for (const odd of ["window", true, 3, {}, ["page"]] as Json[])
    for (const line of lines) line.write({ [line.key]: odd });
  assert.equal(pc.way(), "page");
});

test("the app syncs with this line", () => {
  const hook = readFileSync(
    new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url),
    "utf8",
  );
  assert.match(hook, /openTitlesLines\(live\.settings, update\)/);
});
