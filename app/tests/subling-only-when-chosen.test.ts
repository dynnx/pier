// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import "./_localstorage-stub.ts";
import { settingsLine } from "../src/lib/cloud/settings-lines.ts";
import { savedLearning } from "../src/lib/first-run/learning.ts";
import { restoreSettingsBackup } from "../src/lib/settings/backup-restore.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import * as store from "../src/lib/settings/profile-store.ts";
import * as wait from "../src/lib/settings/subling-wait.ts";
import type { Settings } from "../src/lib/settings/types.ts";
import { sublingShown, withSublingChoice } from "../src/lib/subling/shown.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const { MIRROR_KEY, SHARED_KEY, loadEffective, persistChanges, profileKey } = store;

/** Settings from before Subling had to be chosen. */
const older = (over: Partial<Settings> = {}, key = SHARED_KEY) => {
  const { sublingAway: _, ...rest } = DEFAULT;
  return JSON.stringify({ ...rest, ...over, _savedAt: 10, _savedSource: key });
};
const here = (raw: string | null) => {
  localStorage.clear();
  if (raw == null) return;
  localStorage.setItem(SHARED_KEY, raw);
  localStorage.setItem(MIRROR_KEY, raw);
};
const of = (id = "default", linked = true) => {
  const s = loadEffective(id, linked);
  return { on: s.sublingInPlayer, shown: sublingShown(s) };
};
/** What the app does with a change of the person who has it open. */
const change = (patch: Partial<Settings>, id = "default", linked = true) => {
  const now = loadEffective(id, linked);
  persistChanges({ ...now, ...withSublingChoice(patch, now) }, now, id, linked);
};
const OFF = { on: false, shown: false };
const ON = { on: true, shown: true };

test("a new Pier has no Subling until somebody chooses it", () => {
  here(null);
  assert.deepEqual(of(), OFF);
  change({ hidePosterTitles: true });
  assert.deepEqual(of(), OFF);
  change({ sublingInPlayer: true });
  assert.deepEqual(of(), ON);
  // Paused in the player, its button stays to turn it on again.
  change({ sublingInPlayer: false });
  assert.deepEqual(of(), { on: false, shown: true });
});

test("whoever had Pier keeps Subling as it was, on or off", () => {
  here(older());
  assert.deepEqual(of(), ON);
  here(older({ sublingInPlayer: false }));
  assert.deepEqual(of(), { on: false, shown: true });
  here(JSON.stringify({ hidePosterTitles: true }));
  assert.deepEqual(of(), ON);
});

test("learning on the television counts as chosen", () => {
  here(null);
  change({ sublingTv: { ...DEFAULT.sublingTv, on: true } });
  assert.equal(of().shown, true);
});

test("the welcome turns it on only for whoever says yes", () => {
  const choice = { native: "en", film: "ja" as const, picked: true };
  const answer = (learning: boolean, startedWithout: boolean) => {
    const now = loadEffective("default", true);
    change(savedLearning(now, DEFAULT.sublingTv, { ...choice, learning }, startedWithout).patch);
  };
  here(null);
  assert.equal(wait.pierWithoutSubling(loadEffective("default", true)), true);
  answer(false, true);
  assert.deepEqual(of(), OFF);
  answer(true, true);
  assert.deepEqual(of(), ON);
  // Back, and no after all.
  answer(false, true);
  assert.deepEqual(of(), OFF);
  // The welcome seen again by somebody who has it.
  here(older());
  assert.equal(wait.pierWithoutSubling(loadEffective("default", true)), false);
  answer(false, false);
  assert.deepEqual(of(), ON);
});

test("somebody new starts without it, and the others keep it", () => {
  here(older());
  wait.sublingNotChosen("new-one");
  assert.deepEqual(of("new-one"), OFF);
  assert.deepEqual(of(), ON);
  // Another change of theirs takes it from nobody.
  change({ hidePosterTitles: true }, "new-one");
  assert.equal(loadEffective("default", true).hidePosterTitles, true);
  assert.deepEqual(of("new-one"), OFF);
  assert.deepEqual(of(), ON);
  assert.equal(wait.pierWithoutSubling(loadEffective("new-one", true)), true);
  localStorage.setItem(store.PROFILES_KEY, JSON.stringify({ activeId: "new-one" }));
  assert.equal(wait.pierWithoutSubling(loadEffective("new-one", true)), false);
  change({ sublingInPlayer: true }, "new-one");
  assert.deepEqual(of("new-one"), ON);
  assert.deepEqual(of(), ON);
});

test("somebody new with settings of their own starts without it too", () => {
  here(older());
  wait.sublingNotChosen("new-one");
  assert.deepEqual(of("new-one", false), OFF);
  store.openOwnSettings("new-one");
  assert.deepEqual(of("new-one", false), OFF);
  assert.deepEqual(of(), ON);
  // Another person's settings taken over on purpose come as they are.
  wait.sublingNotChosen("third");
  store.copyBlobToProfile(SHARED_KEY, older({}, profileKey("third")), "third");
  assert.deepEqual(of("third", false), ON);
});

test("the settings file gives somebody new no Subling either", () => {
  here(older());
  wait.sublingNotChosen("new-one");
  const file = JSON.stringify({ ...JSON.parse(older()), _savedAt: 99 });
  assert.equal(store.recoverSettingsFile(file, "new-one", true)?.sublingInPlayer, false);
  assert.deepEqual(of(), ON);
});

test("a backup from before keeps it, one of a Pier without it takes it from nobody", async () => {
  here(null);
  const without = JSON.stringify(loadEffective("default", true));
  await restoreSettingsBackup({ [MIRROR_KEY]: older({}, MIRROR_KEY) });
  assert.deepEqual(of(), ON);
  await restoreSettingsBackup({ [MIRROR_KEY]: without });
  assert.deepEqual(of(), ON);
  here(null);
  await restoreSettingsBackup({ [MIRROR_KEY]: without });
  assert.deepEqual(of(), OFF);
});

test("a Pier where nobody chose it tells the other devices nothing about it", () => {
  const line = () => {
    const now = loadEffective("default", true);
    return settingsLine(() => now, () => {});
  };
  const names = () => JSON.stringify(Object.keys(line().read() as object));
  here(null);
  assert.ok(!names().includes("sublingInPlayer"), names());
  change({ sublingInPlayer: true });
  change({ sublingInPlayer: false });
  assert.ok(names().includes("sublingInPlayer"), names());
});
