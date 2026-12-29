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
  readBook,
  type Json,
  type SyncLine,
} from "../src/lib/tv-link/sync";

const NOW = 1_790_000_000_000;
const KEY = "set|web|christmasBanner";
type Banner = Settings["christmasBanner"];

/** A device whose settings go through the app's own save and load. `old` is a Pier from before. */
function device(banner: Banner = "disabled", { old = false } = {}) {
  let saved = JSON.stringify({ ...DEFAULT, christmasBanner: banner });
  let book = emptyBook();
  let isOld = old;
  const settings = (): Settings => parseStoredSettings(saved).settings;
  const update = (patch: Partial<Settings>) =>
    void (saved = JSON.stringify({ ...settings(), ...patch }));
  const lines = (): SyncLine[] => [
    shared.settingsLine(settings, update),
    ...(isOld ? [] : [shared.christmasLine(settings, update)]),
  ];
  const seen = (now: number) => look(book, lines(), now);
  return {
    banner: () => settings().christmasBanner,
    snow: () => settings().festiveSnow,
    update,
    items: () => book.items,
    look: seen,
    /** The new version is installed: the settings and the book stay as they were on disk. */
    upgrade: () => {
      isOld = false;
      book = readBook(JSON.stringify(book));
    },
    take: (from: { items: () => typeof book.items }, now: number) => {
      seen(now);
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

test("the Christmas banner chosen on one device is there on the other, and off again too", () => {
  const mac = device();
  const pc = device();
  meet(mac, pc, NOW);
  assert.equal(mac.items()[KEY], undefined, "nobody chose anything, so nothing is sent");
  for (const [step, choice] of (["below-hero", "small", "disabled", "small"] as const).entries()) {
    const [from, to] = step % 2 ? [pc, mac] : [mac, pc];
    from.update({ christmasBanner: choice });
    meet(from, to, NOW + 1000 * (step + 1));
    assert.equal(to.banner(), choice, choice);
    assert.equal(from.banner(), choice, choice);
  }
});

test("two devices that stay as they are send nothing back and forth", () => {
  const mac = device("small");
  const pc = device();
  meet(mac, pc, NOW);
  const before = JSON.stringify([mac.items(), pc.items()]);
  for (let i = 1; i < 5; i++) meet(pc, mac, NOW + i * 1000);
  assert.equal(JSON.stringify([mac.items(), pc.items()]), before);
});

test("an older Pier keeps the banner for the others and everything else of it still works", () => {
  const mac = device();
  const older = device("disabled", { old: true });
  const pc = device();
  meet(mac, older, NOW);
  mac.update({ christmasBanner: "small", festiveSnow: true });
  meet(mac, older, NOW + 1000);
  assert.equal(older.banner(), "disabled");
  assert.equal(older.snow(), true, "the settings it knows came in");
  older.look(NOW + 2000);
  older.look(NOW + 3000);
  assert.equal(older.items()[KEY]?.v, "small", "not taken off by a version that doesn't know it");
  older.update({ festiveSnow: false });
  meet(older, pc, NOW + 4000);
  assert.equal(pc.banner(), "small", "passed on by the older one");
  meet(older, mac, NOW + 5000);
  assert.equal(mac.banner(), "small");
  assert.equal(mac.snow(), false, "what the older one changed still travels");
});

test("a device updated later takes what the account had meanwhile", () => {
  for (const own of ["disabled", "below-hero"] as const) {
    const mac = device();
    const later = device(own, { old: true });
    meet(mac, later, NOW);
    mac.update({ christmasBanner: "small" });
    meet(mac, later, NOW + 1000);
    later.upgrade();
    meet(later, mac, NOW + 2000);
    assert.equal(later.banner(), "small", `had ${own}`);
    assert.equal(mac.banner(), "small", `had ${own}`);
  }
});

test("a banner chosen before the update goes out once, and beats nobody's later choice", () => {
  const mac = device("below-hero", { old: true });
  const pc = device("disabled", { old: true });
  meet(mac, pc, NOW);
  mac.upgrade();
  pc.upgrade();
  meet(mac, pc, NOW + 1000);
  assert.equal(pc.banner(), "below-hero");
  pc.update({ christmasBanner: "disabled" });
  meet(pc, mac, NOW + 2000);
  assert.equal(mac.banner(), "disabled");
});

test("a banner only a newer version knows changes nothing here", () => {
  const pc = device("small");
  const line = shared.christmasLine(
    () => ({ ...DEFAULT }),
    (patch) => pc.update(patch),
  );
  for (const odd of ["huge", true, 3, {}, ["small"]] as Json[]) line.write({ [KEY]: odd });
  assert.equal(pc.banner(), "small");
});

test("the app syncs with this line", () => {
  const hook = readFileSync(
    new URL("../src/views/big-picture/phone/use-link-sync.ts", import.meta.url),
    "utf8",
  );
  assert.match(hook, /christmasLine\(live\.settings, update\)/);
});
