import assert from "node:assert/strict";
import test from "node:test";
import { PROFILES_KEY, SHARED_KEY, profileKey } from "../src/lib/settings/profile-store";
import { STORAGE_KEY as KEY } from "../src/lib/stremboxd/session";
import { openApp } from "./helpers/settings-app";

// BUG 413: there was one sign-in for everybody. Whoever signs out first signs out alone, also when
// the others were not opened since the update.
const [SHARED, A, B] = ["p_cc_cc", "p_aa_aa", "p_bb_bb"];
const full = { letterboxd: { enabled: true, mode: "full", username: "anna", encodedConfig: "x" } };

test("the first to sign out doesn't sign out profiles that weren't opened yet", async () => {
  const app = await openApp({
    [PROFILES_KEY]: {
      activeId: SHARED,
      profiles: [SHARED, A, B].map((id) => ({
        id,
        isPrimary: id === SHARED,
        settingsLinked: id === SHARED,
      })),
    },
    [SHARED_KEY]: full,
    [profileKey(A)]: full,
    [profileKey(B)]: full,
    [KEY]: { userToken: "t", userId: "i", username: "anna", displayName: null, loginAt: 1 },
  });
  const user = () => app.letterboxd().session?.username ?? null;
  const signOut = () => app.run(() => app.letterboxd().disconnect());
  const open = (id: string, linked = false) =>
    app.run(() => app.settings().switchProfile(id, linked));
  try {
    assert.equal(user(), "anna");
    await signOut();
    assert.equal(user(), null);
    await open(A);
    assert.equal(user(), "anna");
    await signOut();
    await open(B);
    assert.equal(user(), "anna");
    await open(SHARED, true);
    assert.equal(user(), null);
    await open(A);
    assert.equal(user(), null);
  } finally {
    await app.close();
  }
});
