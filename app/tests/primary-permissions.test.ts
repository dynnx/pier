import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { DEFAULT } from "../src/lib/settings/defaults";
import { SHARED_KEY } from "../src/lib/settings/profile-store";
import { getSecondaryPrivileges } from "../src/lib/profiles/privileges";

// BUG 460: a profile with settings of its own kept its old copy of what the primary allows.
for (const field of ["secondaryPrivileges", "nuvioSecondaryPrivileges"] as const) {
  const nuvio = field === "nuvioSecondaryPrivileges";
  const canAdd = (shared: boolean | null, own: boolean) => {
    localStorage.clear();
    if (shared != null)
      localStorage.setItem(SHARED_KEY, JSON.stringify({ [field]: { canAddProfiles: shared } }));
    const settings = { ...DEFAULT, [field]: { ...DEFAULT[field], canAddProfiles: own } };
    return getSecondaryPrivileges(settings, nuvio).canAddProfiles;
  };
  test(`${field}: what the primary chose last counts for every profile`, () => {
    assert.equal(canAdd(false, true), false);
    assert.equal(canAdd(true, false), true);
    assert.equal(canAdd(null, true), true, "nothing shared yet");
  });
}
