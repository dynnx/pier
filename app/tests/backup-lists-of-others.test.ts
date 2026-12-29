import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";

const { applyBackup, buildBackup, parseBackup } = await import("../src/lib/backup.ts");
const { noteNewPeople, ownListKey, startOwnLists } = await import("../src/lib/own-lists.ts");

// BUG 626: Cleo had no books when the backup was made. She got Anna's and Ben's from it.
const [ANNA, BEN, CLEO] = ["p_a1_b2", "p_c3_d4", "p_e5_f6"];
const BOOKS = "harbor.ebook.favorites.v1";
const BLOCKED = "harbor.music.artist-blocks.v1";
const list = (id: string) => JSON.stringify([{ id, name: id, title: id }]);
const people = (open: string, ids: string[]) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: open,
      profiles: ids.map((id, i) => ({ id, name: id, isPrimary: i === 0, createdAt: 1 })),
    }),
  );

test("who had no books in a backup without profiles gets nobody else's", async () => {
  localStorage.clear();
  people(ANNA, [ANNA, BEN]);
  startOwnLists();
  people(ANNA, [ANNA, BEN, CLEO]);
  noteNewPeople();
  for (const [id, book] of [
    [ANNA, "annas"],
    [BEN, "bens"],
  ]) {
    localStorage.setItem(ownListKey(BOOKS, id), list(book));
    localStorage.setItem(`harbor.watchlist.v1.${id}`, list(book));
  }
  const file = parseBackup(
    JSON.stringify(await buildBackup(["feedDiscover", "watchlist", "other"])),
  );
  assert.ok(file.ok);
  assert.ok(file.backup.data[ownListKey(BOOKS, ANNA)]);

  localStorage.clear();
  people(CLEO, [CLEO]);
  startOwnLists();
  // The music lists take the same way.
  file.backup.data[BLOCKED] = '["x"]';
  file.backup.data[ownListKey(BLOCKED, ANNA)] = '["x"]';
  await applyBackup(file.backup);
  assert.equal(localStorage.getItem(ownListKey(BOOKS, CLEO)), null);
  assert.equal(localStorage.getItem(BOOKS), null);
  assert.equal(localStorage.getItem(ownListKey(BLOCKED, CLEO)), null);
});
