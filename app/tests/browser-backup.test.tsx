import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";

window.__PIER_WEB__ = { version: "test", base: "/" };
const { offOnServer } = await import("../src/lib/server/info.ts");
const { TOP_GROUPS } = await import("../src/views/settings/groups.ts");
const { BACKUP_SECTIONS, USUAL_SECTIONS, backupSectionNote } = await import("../src/lib/backup.ts");

test("backup and restore is there, updates are not", () => {
  assert.equal(offOnServer("updates"), false);
  assert.equal(offOnServer("updates#Backup & restore"), false);
  assert.equal(offOnServer("updates#Updates"), true);
  const group = TOP_GROUPS.find((one) => one.id === "updates")!;
  assert.equal(group.label, "Backup & restore");
  assert.doesNotMatch(group.sub, /updates/i);
});

test("only the part with sign-ins and keys is marked and left out unless chosen", () => {
  const marked = BACKUP_SECTIONS.filter((section) => section.warning).map((section) => section.key);
  assert.deepEqual(marked, ["sessions"]);
  for (const key of ["settings", "addons", "iptv", "manga", "other"] as const)
    assert.ok(USUAL_SECTIONS.includes(key), key);
  // What can still hold a login of its own says so.
  for (const key of ["addons", "iptv"] as const) assert.ok(backupSectionNote(key), key);
});

test("the warning speaks of one marked part, in every language", async () => {
  const line = "The marked part holds your sign-ins, passwords or keys. Keep the file to yourself.";
  const row = new URL("../src/views/settings/backup-row.tsx", import.meta.url);
  assert.ok(readFileSync(row, "utf8").includes(`t("${line}")`));
  const languages = readdirSync(new URL("../src/lib/i18n/locales/", import.meta.url), {
    withFileTypes: true,
  }).filter((one) => one.isDirectory());
  assert.equal(languages.length, 16);
  for (const { name } of languages) {
    const { default: web } = await import(`../src/lib/i18n/locales/${name}/web.ts`);
    assert.ok(web[line], name);
    if (name !== "en") assert.notEqual(web[line], line, name);
  }
});
