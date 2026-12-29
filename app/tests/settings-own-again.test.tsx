import assert from "node:assert/strict";
import test from "node:test";
import { openApp } from "./helpers/settings-app";

// BUG 419: Shared and then Independent wrote the shared settings and keys over the profile's own.
const ID = "p_aa_aa";

test("a profile that goes back to Independent finds its own settings and keys again", async () => {
  const app = await openApp({
    "harbor.profiles.v1": {
      activeId: ID,
      profiles: [{ id: ID, isPrimary: true, settingsLinked: true }],
    },
    "harbor.settings.shared": {
      posterRadius: 3,
      omdbKey: "shared-key",
      letterboxd: { enabled: true, mode: "full", username: "anna", encodedConfig: "x" },
    },
    "harbor.letterboxd.session.v1": {
      userToken: "token-anna",
      userId: "id-anna",
      username: "anna",
      displayName: null,
      loginAt: 1,
    },
  });
  const link = (linked: boolean) => app.run(() => app.settings().setSettingsLinked(linked));
  const now = () => app.settings().settings;
  try {
    // The first time there is nothing of its own yet: it starts as a copy, sign-in included.
    await link(false);
    assert.equal(now().posterRadius, 3);
    assert.equal(now().omdbKey, "shared-key");
    assert.equal(app.letterboxd().session?.username, "anna");

    await app.run(() => app.settings().update({ posterRadius: 11, omdbKey: "own-key" }));
    await link(true);
    assert.equal(now().posterRadius, 3);
    assert.equal(now().omdbKey, "shared-key");
    await app.run(() => app.settings().update({ posterRadius: 5 }));

    await link(false);
    assert.equal(now().posterRadius, 11);
    assert.equal(now().omdbKey, "own-key");
    await link(true);
    assert.equal(now().posterRadius, 5);
  } finally {
    await app.close();
  }
});
