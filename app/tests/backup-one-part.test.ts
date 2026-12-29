import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, backupKeyCount, buildBackup, parseBackup } =
  await import("../src/lib/backup.ts");
const { addToWatchlist, placeSyncedWatchlist, readLocalEntries } =
  await import("../src/lib/watchlist.ts");
const { look, readBook } = await import("../src/lib/tv-link/sync.ts");
const { syncLines } = await import("../src/lib/tv-link/sync-lines.ts");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here.ts");

const { setMangaMatch } = await import("../src/lib/manga-match.ts");

const A = "p_a1_b2";
const B = "p_c3_d4";
const C = "p_e5_f6";
const list = (...ids: string[]) => JSON.stringify(ids.map((id) => ({ id, name: id })));
const watchlist = (id: string) => `harbor.watchlist.v1.${id}`;
const places = (id: string) => `harbor.localcw.v1.${id}`;

const device = (open: string, people: string[], stored: Record<string, string> = {}) => {
  localStorage.clear();
  const profiles = people.map((id, i) => ({ id, name: id, isPrimary: i === 0 }));
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: open, profiles }));
  for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
};
const everything = () => {
  const all: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    all[key] = localStorage.getItem(key)!;
  }
  return all;
};
const read = (text: string) => {
  const file = parseBackup(text);
  assert.ok(file.ok);
  return file.backup;
};
const twoPeople = {
  [watchlist(A)]: list("tt1"),
  [watchlist(B)]: list("tt5", "tt6", "tt7"),
  [places(A)]: '{"tt1":{"t":1}}',
  [places(B)]: '{"tt5":{"t":1},"tt6":{"t":1}}',
};

for (const open of [A, B])
  test(`only the watchlist: everybody gets their own back, with ${open} open`, async () => {
    device(A, [A, B], twoPeople);
    const file = read(JSON.stringify(await buildBackup(["watchlist"])));
    device(open, [A, B]);
    await applyBackup(file);
    for (const [key, value] of Object.entries(twoPeople))
      assert.equal(localStorage.getItem(key), value, key);
  });

test("somebody who isn't here is skipped, and not counted", async () => {
  device(A, [A, B], twoPeople);
  const file = read(JSON.stringify(await buildBackup(["watchlist"])));
  const other = { [watchlist(C)]: list("tt9") };
  device(C, [A, C], other);
  const before = everything();
  const count = backupKeyCount(file);
  await applyBackup(file);
  const after = everything();
  assert.equal(after[watchlist(A)], twoPeople[watchlist(A)]);
  assert.equal(after[watchlist(C)], other[watchlist(C)]);
  assert.equal(
    Object.keys(after).some((key) => key.includes(B)),
    false,
  );
  // The two of A, and the library, which belongs to the device.
  assert.equal(count, 3);
  assert.equal(after["harbor.profiles.v1"], before["harbor.profiles.v1"]);
});

test("one person who isn't here, after a new install: it goes to the open profile", async () => {
  device(A, [A], {
    [watchlist(A)]: list("tt1"),
    [places(A)]: '{"tt1":{"t":1}}',
    "harbor.watchlist.v1": list("old", "old2", "old3"),
    [`harbor.cw.dismissed.private.v1.${A}`]: '{"tt2":1}',
    // A deleted profile left this.
    [`harbor.library.filters.films.${B}`]: '{"sort":"name"}',
  });
  const file = read(JSON.stringify(await buildBackup(["watchlist", "miscState", "other"])));
  device(C, [C]);
  await applyBackup(file);
  assert.equal(localStorage.getItem(watchlist(C)), list("tt1"));
  assert.equal(localStorage.getItem(places(C)), '{"tt1":{"t":1}}');
  assert.equal(localStorage.getItem(`harbor.cw.dismissed.private.v1.${C}`), '{"tt2":1}');
  assert.equal(
    Object.keys(everything()).some((key) => key.includes(A) || key.includes(B)),
    false,
  );
});

test("the same, without any profile id, from before there were profiles", async () => {
  device(C, [C]);
  await applyBackup(
    read(
      JSON.stringify({
        format: "harbor-backup",
        data: { "harbor.watchlist.v1": list("tt1"), "harbor.localcw.v1.default": '{"tt1":{}}' },
      }),
    ),
  );
  assert.equal(localStorage.getItem(watchlist(C)), list("tt1"));
  assert.equal(localStorage.getItem(places(C)), '{"tt1":{}}');
});

test("what the open profile has is neither replaced nor hidden", async () => {
  const own = {
    [places(C)]: '{"tt2":{"t":9}}',
    [`harbor.library.filters.films.${C}`]: '{"sort":"year"}',
  };
  device(A, [A], {
    [`harbor.cw.dismissed.private.v1.${A}`]: '{"tt2":1}',
    [`harbor.library.filters.films.${A}`]: '{"sort":"name"}',
    [`harbor.ratings.${A}`]: "{}",
    [watchlist(A)]: list("tt1"),
  });
  const file = read(JSON.stringify(await buildBackup(["watchlist", "miscState", "other"])));
  device(C, [C], own);
  // The ratings, the watchlist and the library.
  assert.equal(backupKeyCount(file), 3);
  await applyBackup({ ...file, sections: undefined });
  for (const [key, value] of Object.entries(own)) assert.equal(localStorage.getItem(key), value);
  assert.equal(localStorage.getItem(`harbor.cw.dismissed.private.v1.${C}`), null);
  assert.equal(localStorage.getItem(watchlist(C)), list("tt1"));
});

test("several people and none of them here: it stops before anything is written", async () => {
  device(A, [A, B], twoPeople);
  const file = read(JSON.stringify(await buildBackup(["theme", "watchlist"])));
  device(C, [C], { [watchlist(C)]: list("tt9") });
  const before = everything();
  assert.equal(backupKeyCount(file), 0);
  await assert.rejects(applyBackup(file));
  assert.deepEqual(everything(), before);
});

test("the same: the sync has nothing to tell afterwards", async () => {
  device(A, [A, B], twoPeople);
  const file = read(JSON.stringify(await buildBackup(["watchlist"])));
  device(C, [C]);
  addToWatchlist({ id: "tt9", type: "movie", name: "Nine" });
  const lines = syncLines({
    watchlist: readLocalEntries,
    setWatchlist: placeSyncedWatchlist,
    takenOff: takenOffHere(() => C),
  } as never).filter(({ key }) => key === "watchlist|");
  const book = readBook(null, 1000);
  look(book, lines, 2000);
  assert.ok(book.items["watchlist|tt9"]?.v);
  await assert.rejects(applyBackup(file));
  assert.equal(look(book, lines, 3000), false);
});

test("lists of the open profile are joined, also with what this person had", async () => {
  device(A, [A], { [watchlist(A)]: list("tt1", "tt2") });
  const file = read(JSON.stringify(await buildBackup(["watchlist"])));
  device(C, [C], { [watchlist(C)]: list("tt9", "tt2") });
  await applyBackup(file);
  const ids = JSON.parse(localStorage.getItem(watchlist(C)) ?? "[]").map(({ id }: any) => id);
  assert.deepEqual(ids, ["tt9", "tt2", "tt1"]);
});

test("sign-ins and empty lists of several people don't stop a restore", async () => {
  device(C, [C]);
  const data = {
    "harbor.theme": "dark",
    [watchlist(A)]: "[]",
    [watchlist(B)]: "[]",
    [`harbor.tvlink.sync.v1.${A}`]: '{"items":{"a":1}}',
    [`harbor.tvlink.sync.v1.${B}`]: '{"items":{"a":1}}',
  };
  const file = read(JSON.stringify({ format: "harbor-backup", sections: ["theme"], data }));
  assert.equal(backupKeyCount(file), 1);
  await applyBackup(file);
  assert.equal(localStorage.getItem("harbor.theme"), "dark");
  assert.equal(
    Object.keys(everything()).some((key) => key.includes(A) || key.includes(B)),
    false,
  );
});

const blob = (own: string, source = own) =>
  JSON.stringify({ tmdbLanguage: own, _savedAt: 1, _savedSource: `harbor.settings.${source}` });
const theme = (key: string) => JSON.parse(localStorage.getItem(key) ?? "{}").tmdbLanguage;

test("one person's own settings don't become somebody else's", async () => {
  const people = (open: string) => {
    device(open, [A, B]);
    const profiles = [A, B].map((id) => ({ id, name: id, settingsLinked: false }));
    localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: open, profiles }));
  };
  people(A);
  localStorage.setItem(`harbor.settings.${A}`, blob(A));
  localStorage.setItem("harbor.settings", blob(A));
  const file = read(JSON.stringify(await buildBackup(["settings"])));
  people(B);
  localStorage.setItem(`harbor.settings.${B}`, blob(B));
  localStorage.setItem("harbor.settings", blob(B));
  await applyBackup(file);
  assert.equal(theme(`harbor.settings.${A}`), A);
  assert.equal(theme(`harbor.settings.${B}`), B);
  assert.equal(theme("harbor.settings"), B);
});

test("a deleted profile's leftovers stay out of a new file, and stay on the device", async () => {
  const left = `harbor.search.recent.${B}`;
  const inside = `harbor.ebook.resume.v1.${B}.book`;
  device(A, [A], { [watchlist(A)]: list("tt1"), [left]: '["made up"]', [inside]: "{}" });
  const known = new Set(Object.keys(everything()));
  setMangaMatch(B, "mal", "madeup", "7", "Made up");
  assert.equal(Object.keys(everything()).filter((key) => !known.has(key)).length, 1);
  localStorage.setItem("harbor.localcw.v1.default", '{"tt3":{}}');
  const before = everything();
  for (const parts of [undefined, ["watchlist" as const, "miscState" as const]]) {
    const { data } = await buildBackup(parts);
    assert.equal(
      Object.keys(data).some((key) => key.includes(B)),
      false,
    );
    assert.equal(data[watchlist(A)], list("tt1"));
    assert.equal(data["harbor.localcw.v1.default"], '{"tt3":{}}');
  }
  assert.deepEqual(everything(), before);

  const file = read(JSON.stringify(await buildBackup(["watchlist", "miscState"])));
  device(C, [C]);
  await applyBackup(file);
  assert.equal(localStorage.getItem(watchlist(C)), list("tt1"));
});

for (const [what, text] of Object.entries({
  missing: null,
  damaged: '{"activeId":"p_a1_b2","profi',
  empty: JSON.stringify({ activeId: A, profiles: [] }),
  "half readable": JSON.stringify({ activeId: A, profiles: [{ id: A }, null] }),
}))
  test(`a ${what} list of profiles: the file holds everything`, async () => {
    device(A, [A, B], twoPeople);
    if (text === null) localStorage.removeItem("harbor.profiles.v1");
    else localStorage.setItem("harbor.profiles.v1", text);
    const { data } = await buildBackup(["watchlist"]);
    for (const [key, value] of Object.entries(twoPeople)) assert.equal(data[key], value, key);
  });
