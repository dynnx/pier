import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { applyBackup, buildBackup, parseBackup } from "../src/lib/backup.ts";
import { getAllSecrets, getSecret, loadSecrets, setSecret } from "../src/lib/secret-store.ts";

const KEY = "harbor.plugin.secret.v1.x.password";
const ALL = (await buildBackup()).sections!;
const WITHOUT = ALL.filter((part) => part !== "sessions");

const ROSTER = JSON.stringify({
  profiles: [{ id: "default", name: "A", createdAt: 1 }],
  activeId: "default",
});

const file = async (parts?: typeof ALL) => JSON.stringify(await buildBackup(parts));
async function restore(text: string) {
  const read = parseBackup(text);
  assert.ok(read.ok);
  await applyBackup(read.backup);
}

/** In a browser the passwords are in localStorage, in the app in a store of their own. */
for (const where of ["browser", "app"]) {
  const start = async () => {
    if (where === "app" && !Object.keys(getAllSecrets()).length) {
      (globalThis as any).__TAURI_INTERNALS__ = {
        invoke: async (name: string) => (name === "secrets_read" ? '{"made":"up"}' : null),
      };
      await loadSecrets();
      assert.equal(getAllSecrets().made, "up");
    }
    localStorage.setItem("harbor.profiles.v1", ROSTER);
    localStorage.setItem("harbor.trakt.session.v1", "made-up-trakt");
    localStorage.setItem("harbor.games.made", "up");
    setSecret(KEY, "typed-in");
    assert.equal(getAllSecrets()[KEY], where === "app" ? "typed-in" : undefined);
  };

  test(`${where}: without the sign-ins no password of an extension is anywhere in the file`, async () => {
    await start();
    assert.ok(!(await file(WITHOUT)).includes("typed-in"));
    for (const part of WITHOUT) assert.ok(!(await file([part])).includes("typed-in"), part);
  });

  test(`${where}: with the sign-ins it is there and comes back`, async () => {
    for (const parts of [undefined, ["sessions"] as typeof ALL]) {
      await start();
      const text = await file(parts);
      assert.equal(JSON.parse(text).data[KEY], "typed-in");
      setSecret(KEY, null);
      assert.equal(getSecret(KEY), null);
      await restore(text);
      assert.equal(getSecret(KEY), "typed-in");
    }
  });

  test(`${where}: an old file that holds it still restores, whatever parts it names`, async () => {
    for (const sections of [["other"], undefined]) {
      await start();
      setSecret(KEY, null);
      const data = { "harbor.games.made": "old", [KEY]: "typed-in" };
      await restore(JSON.stringify({ format: "harbor-backup", version: 1, sections, data }));
      assert.equal(getSecret(KEY), "typed-in");
      assert.equal(localStorage.getItem("harbor.games.made"), "old");
    }
  });

  test(`${where}: what is typed in here stays if the file has none`, async () => {
    await start();
    await restore(await file(WITHOUT));
    assert.equal(getSecret(KEY), "typed-in");
    // Also a whole file from before the parts, with and without other sign-ins.
    for (const more of [{}, { "harbor.trakt.session.v1": "made-up-trakt" }]) {
      const data = { "harbor.profiles.v1": ROSTER, "harbor.games.made": "old", ...more };
      await restore(JSON.stringify({ format: "harbor-backup", version: 1, data }));
      assert.equal(getSecret(KEY), "typed-in");
      assert.equal(localStorage.getItem("harbor.games.made"), "old");
    }
  });
}
