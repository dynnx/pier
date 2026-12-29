import assert from "node:assert/strict";
import test from "node:test";
import { PROFILES_KEY, SHARED_KEY, profileKey } from "../src/lib/settings/profile-store";
import { STORAGE_KEY as KEY } from "../src/lib/stremboxd/session";
import { openApp } from "./helpers/settings-app";

// BUG 413: with the update nobody who is signed in now has to sign in again.
const [A, B, C] = ["p_aa_aa", "p_bb_bb", "p_cc_cc"];
const lb = (mode: "public" | "full", username: string) => ({
  letterboxd: { enabled: true, mode, username, encodedConfig: "x" },
});

test("every profile whose own settings name the account keeps it, until it signs out", async () => {
  const app = await openApp({
    [PROFILES_KEY]: {
      activeId: A,
      profiles: [A, B, C].map((id, n) => ({ id, isPrimary: n === 0, settingsLinked: false })),
    },
    // Left over from before these profiles had their own settings.
    [SHARED_KEY]: lb("public", "anna"),
    [profileKey(A)]: lb("full", "anna"),
    [profileKey(B)]: lb("full", " ANNA "),
    [profileKey(C)]: lb("full", "cas"),
    [KEY]: { userToken: "t", userId: "i", username: "anna", displayName: null, loginAt: 1 },
  });
  const user = () => app.letterboxd().session?.username ?? null;
  const open = (id: string) => app.run(() => app.settings().switchProfile(id, false));
  try {
    const got = [user()];
    for (const id of [B, C, A]) {
      await open(id);
      got.push(user());
    }
    assert.deepEqual(got, ["anna", "anna", null, "anna"]);
    await app.run(() => app.letterboxd().disconnect());
    assert.equal(user(), null);
    assert.equal(localStorage.getItem(KEY), null);
    await open(B);
    assert.equal(user(), "anna");
    await open(A);
    assert.equal(user(), null);
  } finally {
    await app.close();
  }
});
