import assert from "node:assert/strict";
import test from "node:test";
import { asked, openApp } from "./helpers/settings-app";

// BUG 413: one Letterboxd sign-in was used for every profile, and in Public mode too.
// One start per file run: the sign-in is kept in memory for as long as the app runs.
const KEY = "harbor.letterboxd.session.v1";
const A = "p_aa_aa";
const B = "p_bb_bb";
const session = (username: string) => ({
  userToken: `token-${username}`,
  userId: `id-${username}`,
  username,
  displayName: null,
  loginAt: 1,
});
const lb = (mode: "public" | "full", username: string) => ({
  letterboxd: { enabled: true, mode, username, encodedConfig: "x" },
});

test("each profile only ever has the Letterboxd sign-in of its own settings", async () => {
  const app = await openApp({
    "harbor.profiles.v1": {
      activeId: B,
      profiles: [
        { id: "p_cc_cc", isPrimary: true, settingsLinked: true },
        { id: A, settingsLinked: false },
        { id: B, settingsLinked: false },
      ],
    },
    "harbor.settings.shared": lb("public", "anna"),
    [`harbor.settings.${A}`]: lb("full", "Anna"),
    [`harbor.settings.${B}`]: lb("public", "ben"),
    // Anna's, from before every profile had its own.
    [KEY]: session("anna"),
  });
  const open = (id: string, linked: boolean) =>
    app.run(() => app.settings().switchProfile(id, linked));
  const user = () => app.letterboxd().session?.username ?? null;
  const change = (patch: object) =>
    app.run(() =>
      app.settings().update((now) => ({ letterboxd: { ...now.letterboxd, ...patch } })),
    );
  try {
    // Ben is on Public with his own name: nothing of Anna's, but his public rows work.
    assert.equal(user(), null);
    assert.equal(app.letterboxd().isFullConnected, false);
    assert.equal(app.letterboxd().isActive, true);

    // Filling in her name and choosing Full doesn't give him her account either.
    await change({ mode: "full", username: "anna" });
    assert.equal(user(), null);
    assert.deepEqual(asked, []);
    await change({ mode: "public", username: "ben" });

    // Anna doesn't have to sign in again, and Public means public for her as well.
    await open(A, false);
    assert.equal(user(), "anna");
    await change({ mode: "public" });
    assert.equal(user(), null);
    await change({ mode: "full" });
    assert.equal(user(), "anna");

    // The shared settings are on Public: nothing there, whatever name is filled in.
    await open("p_cc_cc", true);
    assert.equal(user(), null);
    await change({ mode: "full" });
    assert.equal(user(), null);

    // Ben signs in himself. Nobody else's sign-in changes, and his choices go to his account only.
    await open(B, false);
    asked.length = 0;
    await app.run(() => app.letterboxd().login("ben", "x"));
    assert.equal(user(), "ben");
    await open(A, false);
    assert.equal(user(), "anna");
    await open(B, false);
    assert.equal(user(), "ben");
    const tokens = asked.filter((one) => one.token).map((one) => one.token);
    assert.ok(tokens.includes("token-ben"));

    // Signing out is his own as well.
    await app.run(() => app.letterboxd().disconnect());
    await open(A, false);
    assert.equal(user(), "anna");
    await open(B, false);
    assert.equal(user(), null);

    // A sign-in that is answered after the switch to another profile isn't given to that one.
    let answer!: () => void;
    Reflect.set(globalThis, "__letterboxdSlow", new Promise<void>((done) => (answer = done)));
    await app.run(() => app.letterboxd().login("ben", "x"));
    await open(A, false);
    await app.run(() => answer());
    assert.equal(user(), "anna");
    assert.equal(app.settings().settings.letterboxd.username, "Anna");
  } finally {
    await app.close();
  }
});
