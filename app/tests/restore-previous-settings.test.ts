import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import {
  PROFILES_KEY,
  SHARED_KEY,
  applyLegacyToActive,
  profileKey,
  recoverSettingsFile,
  recoverableLegacyBlob,
} from "../src/lib/settings/profile-store";

// BUG 461: "Restore previous settings" was offered to every profile with its own settings, and
// put today's shared ones over them.
const OWN = profileKey("p1");
const set = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const open = (settingsLinked: boolean) =>
  set(PROFILES_KEY, { activeId: "p1", profiles: [{ id: "p1", settingsLinked }] });

test.beforeEach(() => {
  localStorage.clear();
  set(SHARED_KEY, { posterRadius: 3, _savedAt: 10 });
});

test("a profile with saved settings of its own is offered nothing, and keeps them", () => {
  open(false);
  set(OWN, { posterRadius: 11, _savedAt: 20 });
  assert.equal(recoverableLegacyBlob(), null);
  assert.equal(applyLegacyToActive(), false);
  assert.equal(JSON.parse(localStorage.getItem(OWN)!).posterRadius, 11);
});

test("nor is a profile that uses the shared settings: those are its own", () => {
  open(true);
  assert.equal(recoverableLegacyBlob(), null);
});

test("a profile whose settings are gone gets the old ones, also after the restart", () => {
  open(false);
  assert.equal(applyLegacyToActive(), true);
  const file = JSON.stringify({ posterRadius: 1, _savedAt: 20, _savedSource: OWN });
  assert.equal(recoverSettingsFile(file, "p1", false), null);
  assert.equal(JSON.parse(localStorage.getItem(OWN)!).posterRadius, 3);
});
