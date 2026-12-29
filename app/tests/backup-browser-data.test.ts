import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import { applyBackup, buildBackup, downloadBackup, parseBackup } from "../src/lib/backup.ts";
import { backupMissing } from "../src/lib/backup-missing.ts";
import { deleteFontData, loadFontData, saveFontData } from "../src/lib/font-storage.ts";
import { themeKvDelete, themeKvGet, themeKvPut } from "../src/lib/theme-storage.ts";

const FONT = "data:font/woff2;base64,d09GMgABAAAA";
const COLORS =
  "canvas surface elevated raised ink ink-muted ink-subtle edge edge-soft accent accent-soft danger";
const theme = (id: string, name: string) => ({
  id: `user:${id}`,
  name,
  swatch: ["#111111", "#222222", "#333333"],
  tokens: Object.fromEntries(COLORS.split(" ").map((c) => [`--color-${c}`, "#101010"])),
});
const themes = async () =>
  (JSON.parse((await themeKvGet("custom-themes")) ?? "[]") as Array<{ name: string }>).map(
    (t) => t.name,
  );
const settled = () => new Promise((done) => setTimeout(done, 0));

test("a backup brings back uploaded fonts and own themes, which the browser database holds", async () => {
  localStorage.setItem("harbor.theme", "dark");
  await saveFontData("abc12345", FONT);
  await themeKvPut("custom-themes", JSON.stringify([theme("one", "Night"), theme("two", "Day")]));
  const file = JSON.stringify(await buildBackup(["theme"]));

  await deleteFontData("abc12345");
  await themeKvDelete("custom-themes");
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  await settled();
  assert.equal(await loadFontData("abc12345"), FONT);
  assert.deepEqual(await themes(), ["Night", "Day"]);
});

test("fonts go with the settings that list them, and with nothing else", async () => {
  localStorage.setItem("harbor.settings", "{}");
  assert.deepEqual((await buildBackup(["settings"])).fonts, { abc12345: FONT });
  assert.equal((await buildBackup(["manga"])).fonts, undefined);
});

test("something in the file that is no font is left out", () => {
  const file = {
    format: "harbor-backup",
    data: { "harbor.theme": "dark" },
    fonts: {
      good: FONT,
      bad: "https://example.com/a.woff2",
      worse: "data:font/woff2;base64,AA) x",
    },
  };
  const read = parseBackup(JSON.stringify(file));
  assert.ok(read.ok);
  assert.deepEqual(read.backup.fonts, { good: FONT });
});

test("a backup from before this still restores its themes, and newer ones stay", async () => {
  await themeKvPut("custom-themes", "[]");
  const file = {
    format: "harbor-backup",
    sections: ["theme"],
    data: { "harbor.custom-themes.v1": JSON.stringify([theme("one", "Older night")]) },
  };
  const read = parseBackup(JSON.stringify(file));
  assert.ok(read.ok);
  await applyBackup(read.backup);
  await settled();
  assert.deepEqual(await themes(), ["Night", "Day", "Older night"]);
});

test("a saved backup tells its size, and that a font was too big for it", async (t) => {
  let file: Blob | null = null;
  t.mock.method(URL, "createObjectURL", (blob: Blob) => {
    file = blob;
    return "blob:backup";
  });
  const link = { click() {} };
  const body = { appendChild() {}, removeChild() {} };
  Object.assign(globalThis, { document: { createElement: () => link, body } });
  await saveFontData("abc12345", FONT);
  await saveFontData("huge", "x".repeat(64 * 1024 * 1024));
  const saved = await downloadBackup(["settings"]);
  await deleteFontData("huge");
  assert.ok(file);
  const text = await (file as Blob).text();
  assert.ok(saved);
  assert.equal(saved.bytes, (file as Blob).size);
  assert.match(
    backupMissing(saved.backup, (words) => words),
    /fonts, .* were too big/,
  );
  assert.deepEqual(Object.keys(JSON.parse(text).fonts), ["abc12345"]);
});
