import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

// Own themes live in the browser database. A backup holds them, also the one made for a phone,
// and a restore only adds.
type Opening = { onsuccess: (() => void) | null; result: { transaction: unknown } };
let broken = false;
const real = indexedDB.open.bind(indexedDB);
indexedDB.open = ((name: string, version?: number) => {
  const asked = real(name, version) as unknown as Opening;
  if (name !== "harbor-theme") return asked;
  let then: (() => void) | null = null;
  Object.defineProperty(asked, "onsuccess", {
    set: (next) => (then = next),
    get: () => () => {
      const db = asked.result as { transaction: (...given: unknown[]) => unknown };
      const work = Object.getPrototypeOf(db).transaction as (...given: unknown[]) => unknown;
      db.transaction = (stores, mode) => {
        if (broken && mode === "readonly") throw new Error("can't be read");
        return work.call(db, stores, mode);
      };
      then?.();
    },
  });
  return asked;
}) as unknown as typeof indexedDB.open;

const { themeKvGet, themeKvPut } = await import("../src/lib/theme-storage.ts");
await themeKvPut("custom-themes", "[]");
const lib = await import("../src/lib/custom-themes.ts");
const { applyBackup, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup.ts");

const KEY = "harbor.custom-themes.v1";
const COLORS =
  "canvas surface elevated raised ink ink-muted ink-subtle edge edge-soft accent accent-soft danger";
const theme = (id: string, name: string, more: object = {}) => ({
  id: `user:${id}`,
  name,
  blurb: "Mine",
  swatch: ["#111111", "#222222", "#333333"],
  tokens: Object.fromEntries(COLORS.split(" ").map((c) => [`--color-${c}`, "#101010"])),
  ...more,
});
type Theme = ReturnType<typeof theme>;
const settled = () => new Promise((done) => setTimeout(done, 0));
const inStore = async () => JSON.parse((await themeKvGet("custom-themes")) ?? "null") as Theme[];
const restore = async (data: Record<string, string>, more = {}) => {
  const file = parseBackup(
    JSON.stringify({ format: "harbor-backup", sections: ["theme"], data, ...more }),
  );
  assert.ok(file.ok);
  await applyBackup(file.backup);
  await settled();
};
const inFile = (file: { data: Record<string, string> }) =>
  JSON.parse(file.data[KEY] ?? "[]") as Theme[];
async function have(...themes: object[]) {
  for (const { id } of [...lib.getCustomThemes()]) lib.removeCustomTheme(id);
  await settled();
  await restore({ "harbor.theme": "dark", [KEY]: JSON.stringify(themes) });
}

test("a database that can't be read is told in the file, and nothing in it is lost", async () => {
  await themeKvPut("custom-themes", JSON.stringify([theme("one", "Night")]));
  broken = true;
  const file = await buildBackup(["theme"]);
  assert.deepEqual([inFile(file), file.unread], [[], ["themes"]]);
  assert.equal((await buildBackup(["manga"])).unread, undefined);
  // What is restored meanwhile may be another theme with the same name inside.
  await restore({ [KEY]: JSON.stringify([theme("one", "Older night")]) });
  broken = false;
  // It can be read again, without another start.
  const next = await buildBackup(["theme"]);
  assert.equal(next.unread, undefined);
  assert.deepEqual(
    inFile(next)
      .map(({ name }) => name)
      .sort(),
    ["Night", "Older night"],
  );
  assert.equal((await inStore()).length, 2);
});

const COLOR_WAYS = {
  "--color-canvas": "oklch(0.21 0.01 260)",
  "--color-edge": "rgba(255, 255, 255, 0.08)",
  "--color-edge-soft": "oklch(0.98 0.01 90 / 0.04)",
};

test("the file for a phone holds own themes with their colors", async () => {
  const night = theme("night", "Night", { css: ".a { color: red }" });
  Object.assign(night.tokens, COLOR_WAYS);
  await have(night, theme("day", "Day"));
  const file = JSON.parse(JSON.stringify(await buildPhoneBackup()));
  assert.deepEqual(
    inFile(file).sort((a, b) => a.id.localeCompare(b.id)),
    [theme("day", "Day"), night],
  );
  // And they come back from it.
  await have();
  await restore(file.data, { withoutKeys: true });
  assert.deepEqual((await inStore()).map(({ name }) => name).sort(), ["Day", "Night"]);
});

test("one theme with an address in it doesn't keep the others out", async () => {
  const away = theme("away", "Away", { css: "@import url(https://fonts.example/x.css)" });
  await have(away, theme("day", "Day"));
  assert.deepEqual(
    inFile(await buildPhoneBackup()).map(({ name }) => name),
    ["Day"],
  );
});

test("a real sign-in under the name tokens stays out of the phone's file", async () => {
  const word = "MADEUPSIGNIN";
  const swapped = (tokens: object) => ({ ...theme("odd", "Odd"), tokens });
  const { tokens } = theme("odd", "Odd");
  await have(
    theme("day", "Day"),
    swapped({ ...tokens, access: word }),
    { ...swapped({ ...tokens, "--color-canvas": `Bearer ${word}` }), id: "user:odd2" },
    { ...swapped({ ...tokens, "--session-token": "#101010", "--x": word }), id: "user:odd3" },
    theme("code", "Code", { js: `const token = "${word}"` }),
    theme("deep", "Deep", { background: { tokens: word } }),
  );
  // The same name in every other place, also where themes are only chosen.
  for (const [key, value] of Object.entries({
    "harbor.theme": { tokens: word },
    "harbor.settings": { theme: { preset: "dark", tokens: { "--color-canvas": word } } },
    "harbor.collections.v1": [{ id: "one", tokens: { "--color-canvas": word } }],
    "harbor.customlists.v1": [{ id: "one", tokens: word }],
    "harbor.pagecollrows.v1": [{ id: "one", tokens: { "--color-canvas": word } }],
  }))
    localStorage.setItem(key, JSON.stringify(value));
  const text = JSON.stringify(await buildPhoneBackup());
  assert.ok(!text.includes(word), text.slice(Math.max(0, text.indexOf(word) - 200)));
  assert.deepEqual(
    inFile(JSON.parse(text)).map(({ name, ...rest }) => [name, "background" in rest]),
    // The picture behind it goes without.
    [
      ["Day", false],
      ["Deep", false],
    ],
  );
  for (const key of ["settings", "collections.v1", "customlists.v1", "pagecollrows.v1"])
    localStorage.removeItem(`harbor.${key}`);
});

test("a restore only adds: the same id with other content keeps both", async () => {
  const here = theme("one", "Night, changed here");
  await have(here, theme("two", "Day"));
  const file = { [KEY]: JSON.stringify([theme("one", "Night"), theme("two", "Day")]) };
  await restore(file);
  const both = await inStore();
  assert.deepEqual(
    both.map(({ name }) => name),
    ["Night, changed here", "Day", "Night"],
  );
  assert.deepEqual(both[0], here);
  assert.equal(new Set(both.map(({ id }) => id)).size, 3);
  assert.ok(both.every(({ id }) => /^user:[A-Za-z0-9:._-]{1,115}$/.test(id)));
  // The same file once more adds nothing.
  await restore(file);
  assert.deepEqual(await inStore(), both);
});

test("a theme that went without its web picture is still the same one", async () => {
  const photo = { image: "https://pictures.example/sea", blur: 4 };
  await have(theme("sea", "Sea", { background: photo }));
  const file = JSON.stringify(await buildPhoneBackup());
  assert.ok(!file.includes("pictures.example"));
  assert.equal(inFile(JSON.parse(file)).length, 1);
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  await settled();
  const kept = (await inStore()) as unknown as { name: string; background: object }[];
  assert.deepEqual(
    kept.map(({ name, background }) => [name, background]),
    [["Sea", photo]],
  );
});
