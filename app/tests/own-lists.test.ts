import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import "./_indexeddb-stub.ts";
import type { EBook } from "../src/lib/ebook/api";
import type { SyncItems } from "../src/lib/tv-link/sync";

const library = await import("../src/lib/ebook/library");
const { forgetOwnLists, noteNewPeople, noteOwnLists, OWN_LISTS_KEY, startOwnLists } =
  await import("../src/lib/own-lists");
const { catchUpEBooks } = await import("../src/lib/ebook/catch-up");
const { freeLibraryId } = await import("../src/lib/ebook/sources");
const { bookShelf } = await import("../src/lib/tv-link/book-store");
const { applyBackup, buildBackup, buildPhoneBackup, parseBackup } =
  await import("../src/lib/backup");

const SHARED = "harbor.ebook.library.v1";
const [ANN, BEN, KIM, NEW] = ["p_ann_1", "p_ben_1", "p_kim_1", "p_new_1"];
type Person = { id: string; isPrimary?: boolean; kid?: object | null };
const FAMILY: Person[] = [
  { id: ANN, isPrimary: true },
  { id: BEN },
  { id: KIM, kid: { age: 7, parentPinHash: null } },
];

const book = (n: number): EBook => ({
  id: `source:${encodeURIComponent(freeLibraryId("gutendex"))}:${n}`,
  source: "source",
  providerId: freeLibraryId("gutendex"),
  sourceItemId: String(n),
  title: `Book ${n}`,
  authors: ["Somebody"],
  description: "",
  genres: [],
});
const text = (...ns: number[]) => JSON.stringify(ns.map(book));

let people: Person[] = [];
function roster(next: Person[], open = next[0].id): void {
  people = next;
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: open, profiles: next }));
}
const open = (id: string) => roster(people, id);
/** A device as the last version left it: one list for everybody. */
function device(shared: string | null, who = FAMILY): void {
  localStorage.clear();
  roster(who);
  if (shared) localStorage.setItem(SHARED, shared);
  noteOwnLists();
}
const titles = () => library.ebookLibrary().map(({ sourceItemId }) => Number(sourceItemId));
const seen = (id: string) => (open(id), titles());
const everybody = () => Object.fromEntries(people.map(({ id }) => [id, seen(id)]));
const toggle = (id: string, n: number) => (open(id), library.toggleEBookLibrary(book(n)));

async function save(id = ANN, phone = false): Promise<string> {
  open(id);
  return JSON.stringify(phone ? await buildPhoneBackup() : await buildBackup());
}
async function restore(file: string): Promise<void> {
  const read = parseBackup(file);
  assert.ok(read.ok);
  await applyBackup(read.backup);
  people = JSON.parse(localStorage.getItem("harbor.profiles.v1")!).profiles;
}
/** The same file as an older version made it. */
function older(file: string, books: string, profiles = true): string {
  const backup = JSON.parse(file);
  for (const key of Object.keys(backup.data))
    if (key.startsWith("harbor.ebook.") || (!profiles && key === "harbor.profiles.v1"))
      delete backup.data[key];
  backup.data[SHARED] = books;
  return JSON.stringify(backup);
}

test("everybody goes on from the shared list until their own first change", () => {
  device(text(1, 2));
  assert.deepEqual(everybody(), { [ANN]: [1, 2], [BEN]: [1, 2], [KIM]: [] });
  toggle(ANN, 1);
  toggle(BEN, 3);
  toggle(KIM, 4);
  assert.deepEqual(everybody(), { [ANN]: [2], [BEN]: [3, 1, 2], [KIM]: [4] });
  assert.equal(localStorage.getItem(SHARED), text(1, 2), "the shared list is as it was");
  toggle(BEN, 1);
  toggle(BEN, 2);
  toggle(BEN, 3);
  assert.deepEqual(seen(BEN), [], "emptied is not the same as never changed");
});

test("a new profile starts empty, and so does a child who grows up", () => {
  device(text(1));
  roster([...FAMILY, { id: NEW }]);
  assert.deepEqual(seen(NEW), []);
  roster([...FAMILY.slice(0, 2), { id: KIM, kid: null }]);
  assert.deepEqual(seen(KIM), []);
  // Somebody who becomes a child sees nothing of the grown-ups any more.
  roster([FAMILY[0], { id: BEN, kid: { age: 9 } }]);
  assert.deepEqual(everybody(), { [ANN]: [1], [BEN]: [] });
});

test("what was saved before there were profiles goes to the first one only", () => {
  localStorage.clear();
  noteOwnLists();
  library.toggleEBookLibrary(book(1));
  roster([{ id: ANN, isPrimary: true }, { id: NEW }]);
  assert.deepEqual(everybody(), { [ANN]: [1], [NEW]: [] });
});

test("nobody loses a list while the profiles or a list can't be read", () => {
  device(text(1));
  localStorage.removeItem(OWN_LISTS_KEY);
  const good = localStorage.getItem("harbor.profiles.v1")!;
  localStorage.setItem("harbor.profiles.v1", good.slice(0, -9));
  noteOwnLists();
  assert.equal(localStorage.getItem(OWN_LISTS_KEY), null);
  localStorage.setItem("harbor.profiles.v1", good);
  assert.deepEqual(seen(BEN), [1]);

  toggle(BEN, 2);
  localStorage.setItem(`${SHARED}.${BEN}`, "[{");
  assert.deepEqual(seen(BEN), [], "not the shared one again");
  toggle(BEN, 5);
  const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)!);
  assert.ok(kept.some((key) => key.startsWith(`${SHARED}.${BEN}`) && localStorage.getItem(key) === "[{"));
});

test("without room nothing changes", () => {
  device(text(1, 2));
  open(BEN);
  const { setItem } = localStorage;
  localStorage.setItem = () => {
    throw new DOMException("full", "QuotaExceededError");
  };
  try {
    assert.equal(library.toggleEBookLibrary(book(1)), true);
    assert.deepEqual(titles(), [1, 2]);
  } finally {
    localStorage.setItem = setItem;
  }
});

test("a deleted profile takes only its own list along", async () => {
  device(text(1));
  toggle(ANN, 2);
  toggle(BEN, 3);
  await forgetOwnLists(ANN);
  roster(FAMILY.slice(1), BEN);
  assert.deepEqual(everybody(), { [BEN]: [3, 1], [KIM]: [] });
  assert.equal(localStorage.getItem(`${SHARED}.${ANN}`), null);
  // The same id again, from another device: nothing of before.
  assert.equal(localStorage.getItem(`harbor.ebook.changes.v1.${ANN}`), null);
});

let clock = 1_800_000_000_000;
function round(id: string, file: SyncItems): void {
  open(id);
  const real = Date.now;
  Date.now = () => (clock += 1000);
  try {
    const news = bookShelf.round(file, clock);
    assert.ok(news);
    Object.assign(file, news);
    bookShelf.arrived();
  } finally {
    Date.now = real;
  }
}
const inFile = (file: SyncItems) =>
  Object.entries(file)
    .filter(([key, item]) => key.startsWith("b|") && (item.v as { saved?: boolean })?.saved)
    .map(([key]) => Number(key.split(":")[1]))
    .sort();

test("the sync of one person never touches the list of another", () => {
  device(text(1));
  const [ann, ben]: SyncItems[] = [{}, {}];
  toggle(BEN, 2);
  round(ANN, ann);
  round(BEN, ben);
  assert.deepEqual([inFile(ann), inFile(ben)], [[1], [2]], "a copied book is no new save");
  // Ann takes a book off on another device, and saves one there.
  const none = { title: "", author: "", saved: false, fav: false, later: false };
  ann["b|gutenberg:1"] = { at: (clock += 1000), v: { ...none } as never };
  ann["b|gutenberg:7"] = { at: clock, v: { ...none, title: "Book 7", saved: true } as never };
  round(ANN, ann);
  assert.deepEqual(everybody(), { [ANN]: [7], [BEN]: [2, 1], [KIM]: [] });
  round(KIM, {});
  round(BEN, ben);
  assert.deepEqual(everybody(), { [ANN]: [7], [BEN]: [2, 1], [KIM]: [] });
  assert.deepEqual([inFile(ann), inFile(ben)], [[7], [2]]);
});

test("a backup brings everybody's own list back, and an older version all of them", async () => {
  device(text(1));
  toggle(BEN, 2);
  toggle(KIM, 4);
  for (const phone of [false, true]) {
    const file = await save(ANN, phone);
    const { data } = JSON.parse(file);
    const ids = (JSON.parse(data[SHARED]) as EBook[]).map((one) => Number(one.sourceItemId));
    assert.deepEqual(ids.sort(), [1, 2, 4]);
    device(null, [{ id: NEW, isPrimary: true }]);
    await restore(file);
    assert.deepEqual(seen(ANN), [1]);
    assert.deepEqual(seen(BEN), [2, 1]);
    assert.deepEqual(seen(KIM), [4]);
    device(text(1));
    toggle(BEN, 2);
    toggle(KIM, 4);
  }
});

test("a restore only adds, also for who has no own list yet", async () => {
  device(text(1));
  toggle(BEN, 2);
  const file = await save();
  device(text(5));
  await restore(file);
  assert.deepEqual(everybody(), { [ANN]: [5, 1], [BEN]: [5, 2, 1], [KIM]: [] });
  // Taken off since: it is saved now, so the other devices don't take it off again.
  toggle(ANN, 1);
  open(ANN);
  await restore(file);
  assert.deepEqual(seen(ANN), [5, 1]);
  const log = JSON.parse(localStorage.getItem(`harbor.ebook.changes.v1.${ANN}`)!);
  assert.equal(log["gutenberg:1"].saved.on, true);
});

test("the one list of an older backup is for the grown-ups", async () => {
  device(text(5));
  toggle(KIM, 4);
  const file = older(await save(), text(1));
  await restore(file);
  assert.deepEqual(everybody(), { [ANN]: [5, 1], [BEN]: [5, 1], [KIM]: [4] });
  // A child here stays one, whatever the file says.
  const grown = JSON.parse(file);
  const list = JSON.parse(grown.data["harbor.profiles.v1"]);
  for (const person of list.profiles) person.kid = null;
  grown.data["harbor.profiles.v1"] = JSON.stringify(list);
  await restore(JSON.stringify(grown));
  assert.deepEqual(seen(KIM), [4]);
  // Without the profiles in it, and on a new device.
  device(null);
  await restore(older(file, text(1), false));
  assert.deepEqual(everybody(), { [ANN]: [1], [BEN]: [1], [KIM]: [] });
  device(null, [{ id: NEW, isPrimary: true }]);
  await restore(file);
  assert.deepEqual([seen(ANN), seen(BEN), seen(KIM)], [[1], [1], []]);
});

test("a part of a backup from people who aren't here still brings the books", async () => {
  device(text(1));
  toggle(BEN, 2);
  open(ANN);
  const file = JSON.stringify(await buildBackup(["other"]));
  device(null, [{ id: NEW, isPrimary: true }]);
  await restore(file);
  assert.deepEqual(seen(NEW).sort(), [1, 2]);
  // Of the others here, nobody asked for them.
  device(null, [{ id: NEW, isPrimary: true }, { id: "p_old_1" }]);
  await restore(file);
  assert.deepEqual(seen("p_old_1"), []);
});

/** The start of this version. */
function start(): void {
  startOwnLists();
  catchUpEBooks();
}
/** What somebody saves or takes off with an older version, which has one list and one log. */
function onOlder(who: string, n: number, on = true): void {
  const list = (JSON.parse(localStorage.getItem(SHARED) ?? "[]") as EBook[]).filter(
    ({ sourceItemId }) => sourceItemId !== String(n),
  );
  localStorage.setItem(SHARED, JSON.stringify(on ? [book(n), ...list] : list));
  const log = JSON.parse(localStorage.getItem("harbor.ebook.changes.v1") ?? "{}");
  log[`gutenberg:${n}`] = { saved: { on, at: (clock += 1000) + 1e12, by: who } };
  localStorage.setItem("harbor.ebook.changes.v1", JSON.stringify(log));
}

test("what is saved after going back to an older version is there after the next update", () => {
  device(text(1, 2));
  start();
  toggle(ANN, 3);
  toggle(KIM, 7);
  onOlder(ANN, 4);
  start();
  assert.deepEqual(everybody(), { [ANN]: [4, 3, 1, 2], [BEN]: [4, 1, 2], [KIM]: [7] });
  // Once: what is taken off now stays off, whatever the shared list still has.
  toggle(ANN, 4);
  toggle(ANN, 1);
  start();
  start();
  assert.deepEqual(seen(ANN), [3, 2]);
  // Taken off there by Ann: off for her only.
  toggle(BEN, 5);
  onOlder(ANN, 2, false);
  start();
  assert.deepEqual([seen(ANN), seen(BEN)], [[3], [5, 4, 1, 2]]);
  // It goes to the file of who saved it.
  onOlder(ANN, 6);
  start();
  const [ann, ben]: SyncItems[] = [{}, {}];
  round(ANN, ann);
  round(BEN, ben);
  assert.ok(inFile(ann).includes(6));
  assert.ok(!inFile(ben).includes(6));
});

test("someone made while an older version ran goes on from its list, someone made here does not", () => {
  device(text(1));
  start();
  roster([...FAMILY, { id: NEW }]);
  noteNewPeople();
  start();
  assert.deepEqual(seen(NEW), []);
  roster([...FAMILY, { id: NEW }, { id: "p_old_1" }, { id: "p_kid_1", kid: { age: 5 } }]);
  onOlder("p_old_1", 4);
  start();
  assert.deepEqual([seen("p_old_1"), seen(NEW), seen("p_kid_1")], [[4, 1], [4], []]);
});

test("a new backup restored in an older version, and more saved there, all come along", async () => {
  device(text(1));
  start();
  toggle(BEN, 2);
  toggle(KIM, 9);
  const { data } = JSON.parse(await save());
  localStorage.clear();
  for (const [key, value] of Object.entries(data)) localStorage.setItem(key, value as string);
  people = FAMILY;
  onOlder(ANN, 20);
  start();
  assert.deepEqual(everybody(), { [ANN]: [20, 1], [BEN]: [20, 2, 1], [KIM]: [9] });
});

test("while a list can't be read, the next start tries again", () => {
  device(text(1));
  start();
  toggle(ANN, 3);
  toggle(BEN, 5);
  onOlder(ANN, 4);
  const good = localStorage.getItem(`${SHARED}.${BEN}`)!;
  localStorage.setItem(`${SHARED}.${BEN}`, "[{");
  start();
  localStorage.setItem(`${SHARED}.${BEN}`, good);
  start();
  assert.deepEqual([seen(ANN), seen(BEN)], [[4, 3, 1], [4, 5, 1]]);
});
