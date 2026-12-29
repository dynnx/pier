import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";

// Liked songs, songs played last and own playlists are a database of the desktop app. Reading and
// joining one is tested in `music/backup_tests.rs`; here a library is only a text on a made-up disk.
const libraries = new Map<string, string>();
const broken = new Set<string>();
let refusal: string | null = null;
let asked: string[] = [];
const nameOf = (profile: string | null) =>
  !profile || profile === "default" ? "music.db" : `music-${profile}.db`;

Object.assign(globalThis, {
  __TAURI_INTERNALS__: {
    invoke: async (name: string, given?: { profile: string | null; library?: string }) => {
      if (name === "plugin:fs|exists") return false;
      if (!name.startsWith("music_backup_")) return null;
      const file = nameOf(given!.profile);
      asked.push(`${name.slice("music_backup_".length)} ${file}`);
      if (refusal) throw refusal;
      if (broken.has(file)) throw "Music database is damaged";
      if (name === "music_backup_read") return libraries.get(file) ?? null;
      const own = libraries.get(file);
      libraries.set(file, own ? `${own}+${given!.library}` : given!.library!);
      return null;
    },
  },
});
const { applyBackup, backupKeyCount, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup.ts");

const { firstLibraryOwner, openLibrary, swapLibraries } =
  await import("../src/lib/music/first-library.ts");
const { backupMissing } = await import("../src/lib/backup-missing.ts");

const ANA = "p_aaaa_1";
const BEN = "p_bbbb_2";
const CLEO = "p_cccc_3";
const PEOPLE = "harbor.profiles.v1";
const people = (...ids: string[]) =>
  JSON.stringify({
    activeId: ids[0],
    profiles: ids.map((id, at) => ({ id, name: id, isPrimary: at === 0 })),
  });

function device(here: string[], files: Record<string, string> = {}): void {
  localStorage.clear();
  localStorage.setItem("harbor.profile.lastSelectAt", "1");
  if (here.length > 0) localStorage.setItem(PEOPLE, people(...here));
  libraries.clear();
  for (const [name, text] of Object.entries(files)) libraries.set(name, text);
}
async function restore(file: string): Promise<void> {
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
}
const disk = () => Object.fromEntries(libraries);
const save = async (parts?: string[]) => JSON.stringify(await buildBackup(parts as never));

beforeEach(() => {
  broken.clear();
  refusal = null;
  asked = [];
});

test("everybody's liked songs and playlists come back on a new device", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const file = await save();
  const read = JSON.parse(file);
  assert.deepEqual(read.music, { [ANA]: "ana", [BEN]: "ben" });
  assert.equal(read.unread, undefined);
  // An older version puts everything in `data` into localStorage, which is too small for a library.
  assert.ok(!JSON.stringify(read.data).includes('"ben"'));

  device([]);
  await restore(file);
  assert.deepEqual(disk(), { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
});

test("a library goes to the same person, whoever is the main one here", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const file = await save(["other"]);
  device([BEN, ANA], { "music.db": "own" });
  await restore(file);
  assert.deepEqual(disk(), { "music.db": "own+ben", [`music-${ANA}.db`]: "ana" });
});

test("a backup of one person can go to the open profile, one of several strangers to nobody", async () => {
  device([ANA], { "music.db": "ana" });
  const one = await save(["other"]);
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const two = await save(["other"]);

  device([CLEO], { "music.db": "own" });
  await restore(one);
  assert.deepEqual(disk(), { "music.db": "own+ana" });
  device([CLEO], { "music.db": "own" });
  await restore(two);
  assert.deepEqual(disk(), { "music.db": "own" });
});

test("a library that can't be read is told, and the rest goes along", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  broken.add("music.db");
  const file = JSON.parse(await save());
  assert.deepEqual(file.unread, ["music"]);
  assert.deepEqual(file.music, { [BEN]: "ben" });

  // One that can't be read here stops nothing else either.
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  broken.clear();
  const good = await save();
  broken.add("music.db");
  device([]);
  await restore(good);
  assert.deepEqual(disk(), { [`music-${BEN}.db`]: "ben" });
});

test("an app without Music says nothing about it", async () => {
  device([ANA, BEN]);
  for (const words of [
    "Music is unavailable in this installation.",
    "Command music_backup_read not found",
  ]) {
    refusal = words;
    asked = [];
    const file = JSON.parse(await save());
    assert.equal(file.unread, undefined);
    assert.equal(file.music, undefined);
    assert.equal(asked.length, 1);
  }
});

test("only with the part it belongs to, and also on a phone", async () => {
  device([ANA], { "music.db": "ana" });
  assert.equal(JSON.parse(await save(["watchlist"])).music, undefined);
  assert.deepEqual(asked, []);
  assert.deepEqual((await buildPhoneBackup()).music, { [ANA]: "ana" });
});

test("a file with nothing but Music is a backup, and counts", async () => {
  device([ANA], { "music.db": "ana" });
  const file = JSON.parse(await save(["other"]));
  file.data = {};
  const read = parseBackup(JSON.stringify(file));
  assert.ok(read.ok);
  assert.equal(backupKeyCount(read.backup), 1);
  const without = parseBackup(JSON.stringify({ ...file, music: { [ANA]: 5 } }));
  assert.equal(without.ok, false);
});

test("the second library of the main profile stays apart", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${ANA}.db`]: "second" });
  const file = await save();
  device([]);
  await restore(file);
  assert.deepEqual(disk(), { "music.db": "ana", [`music-${ANA}.db`]: "second" });
});

test("a backup says that songs were left out, also when they were all there was (BUG 128)", async () => {
  const some = '{"left_out":2,"songs":[]}';
  device([ANA, BEN], { "music.db": some, [`music-${BEN}.db`]: '{"left_out":1}' });
  const read = JSON.parse(await save());
  assert.equal(read.songsLeftOut, true);
  assert.deepEqual(read.music, { [ANA]: some });
  assert.match(
    backupMissing(read, (text) => text),
    /^Songs whose address contains a private key/,
  );
  device([ANA], { "music.db": '{"left_out":1}' });
  const none = JSON.parse(await save());
  assert.equal(none.songsLeftOut, true);
  assert.equal(none.music, undefined);
  device([ANA], { "music.db": '{"songs":[{"title":"{\\"left_out\\":2}"}]}' });
  const all = JSON.parse(await save());
  assert.equal(all.songsLeftOut, undefined);
  assert.equal(
    backupMissing(all, (text) => text),
    "",
  );
});

/** Whose songs are where, as the player asks for them. */
function songsOf(id: string): string | undefined {
  const state = JSON.parse(localStorage.getItem(PEOPLE)!);
  localStorage.setItem(PEOPLE, JSON.stringify({ ...state, activeId: id }));
  const songs = libraries.get(nameOf(openLibrary()));
  localStorage.setItem(PEOPLE, JSON.stringify(state));
  return songs;
}
const main = () =>
  JSON.parse(localStorage.getItem(PEOPLE)!).profiles.find((one: any) => one.isPrimary).id;

test("the songs of the main profile here don't go to the main one of the file (BUG 642)", async () => {
  device([ANA, BEN, CLEO], {
    "music.db": "ana",
    [`music-${BEN}.db`]: "ben",
    [`music-${CLEO}.db`]: "cleo",
  });
  const all = await save();
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const without = await save();

  for (const [file, cleos] of [
    [all, "own+cleo"],
    [without, "own"],
  ]) {
    device([CLEO], { "music.db": "own" });
    await restore(file);
    assert.equal(main(), ANA);
    assert.deepEqual([ANA, BEN, CLEO].map(songsOf), ["ana", "ben", cleos]);
    // What is saved now goes to the same people on the next device.
    const next = await save();
    // Twice moves nobody's songs a second time.
    await restore(file);
    assert.match(songsOf(CLEO)!, /^own/);
    assert.doesNotMatch(songsOf(ANA)! + songsOf(BEN), /own|cleo/);
    device([]);
    await restore(next);
    assert.deepEqual([ANA, BEN, CLEO].map(songsOf), ["ana", "ben", cleos]);
  }
});

test("a restore that stops after the profiles leaves the songs with their owner", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const file = await save();
  device([CLEO], { "music.db": "own" });
  broken.add("music.db").add(`music-${ANA}.db`);
  await restore(file);
  assert.deepEqual([ANA, BEN, CLEO].map(songsOf), [undefined, "ben", "own"]);
});

test("a new device's empty profile makes room, and its library is the main one's", async () => {
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  const file = await save();
  device([CLEO]);
  assert.equal(firstLibraryOwner(), CLEO);
  await restore(file);
  assert.deepEqual(disk(), { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  assert.deepEqual([ANA, BEN].map(songsOf), ["ana", "ben"]);
});

test("the second library goes with whoever has the first", async () => {
  device([ANA], { "music.db": "ana" });
  const file = await save();
  device([CLEO], { "music.db": "own", [`music-${CLEO}.db`]: "second" });
  await restore(file);
  const { music } = JSON.parse(await save());
  assert.deepEqual(music, { [ANA]: "ana", [CLEO]: "own", [`second:${CLEO}`]: "second" });
});

test("a library given to somebody else goes along as theirs, and comes back to them", async () => {
  const files = { "music.db": "cleos", [`music-${CLEO}.db`]: "anas", [`music-${BEN}.db`]: "ben" };
  device([ANA, BEN, CLEO], files);
  firstLibraryOwner();
  assert.ok(swapLibraries(ANA, CLEO));
  assert.deepEqual(disk(), files);
  const file = await save();
  assert.deepEqual(JSON.parse(file).music, { [ANA]: "anas", [BEN]: "ben", [CLEO]: "cleos" });
  assert.ok(!file.includes("first-library"));
  await restore(file);
  assert.deepEqual([ANA, BEN, CLEO].map(songsOf), ["anas+anas", "ben+ben", "cleos+cleos"]);
  device([]);
  await restore(file);
  assert.deepEqual([ANA, BEN, CLEO].map(songsOf), ["anas", "ben", "cleos"]);
});

test("handing over the main profile, and deleting the old one, mixes no songs", () => {
  const list = (first: string, ...ids: string[]) =>
    localStorage.setItem(
      PEOPLE,
      JSON.stringify({
        activeId: ids[0],
        profiles: ids.map((id) => ({ id, name: id, isPrimary: id === first })),
      }),
    );
  device([ANA, BEN], { "music.db": "ana", [`music-${BEN}.db`]: "ben" });
  assert.deepEqual([ANA, BEN].map(songsOf), ["ana", "ben"]);
  list(BEN, ANA, BEN);
  assert.deepEqual([ANA, BEN].map(songsOf), ["ana", "ben"]);
  list(BEN, BEN);
  assert.equal(songsOf(BEN), "ben");
  list(ANA, ANA, BEN);
  assert.deepEqual([ANA, BEN].map(songsOf), ["ana", "ben"]);
});
