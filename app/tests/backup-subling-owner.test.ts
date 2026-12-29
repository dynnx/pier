import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");

const { SUBLING_LINK_KEY: LINK } = await import("../src/lib/subling/owner.ts");
const link = (profile: string) => JSON.stringify({ profile });

test("a backup never says whose the Subling words of this device are (BUG 326)", async () => {
  localStorage.setItem(LINK, link("p_a1_b2"));
  const made = await buildBackup();
  assert.equal(LINK in made.data, false);
  // Neither does one from before, which has it.
  made.data[LINK] = link("p_a1_b2");
  const file = parseBackup(JSON.stringify(made));
  assert.ok(file.ok);
  localStorage.setItem(LINK, link("p_c3_d4"));
  await applyBackup(file.backup);
  assert.equal(localStorage.getItem(LINK), link("p_c3_d4"));
  localStorage.removeItem(LINK);
  await applyBackup(file.backup);
  assert.equal(localStorage.getItem(LINK), null);
});
