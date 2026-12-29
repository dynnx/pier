import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { EBook } from "../src/lib/ebook/api";
import type { SyncItems } from "../src/lib/tv-link/sync";

const library = await import("../src/lib/ebook/library");
const { applyEBookResume, saveEBookResume } = await import("../src/lib/ebook/reader-state");
const { bookFromSharedName, sharedBookName } = await import("../src/lib/ebook/shared-name");
const { freeLibraryId } = await import("../src/lib/ebook/sources");
const { bookShelf, placeElsewhere } = await import("../src/lib/tv-link/book-store");
const { openLibraryBooksPage } = await import("../src/lib/ebook/open-catalogs");

const START = 1_800_000_000_000;
let clock = START;
Date.now = () => clock;

/** One computer or phone: its own storage, and who is using it. */
type Device = Record<string, string>;
let device: Device = {};
function use(next: Device, profile = "p1", people = ["p1"]): void {
  Object.keys(device).forEach((key) => delete device[key]);
  for (let i = localStorage.length - 1; i >= 0; i -= 1)
    device[localStorage.key(i)!] = localStorage.getItem(localStorage.key(i)!)!;
  localStorage.clear();
  device = next;
  for (const [key, value] of Object.entries(next)) localStorage.setItem(key, value);
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: profile,
      profiles: people.map((id, index) => ({ id, isPrimary: index === 0 })),
    }),
  );
}

const gutenberg = (n: number, title = `Book ${n}`): EBook => ({
  id: `source:${encodeURIComponent(freeLibraryId("gutendex"))}:${n}`,
  source: "source",
  providerId: freeLibraryId("gutendex"),
  sourceItemId: String(n),
  title,
  authors: ["Somebody"],
  description: "",
  genres: [],
});
const name = (n: number) => `gutenberg:${n}`;

function round(file: SyncItems): number {
  clock += 1000;
  const news = bookShelf.round(file, clock);
  assert.ok(news, "the books here can be read");
  Object.assign(file, news);
  bookShelf.arrived();
  return Object.keys(news).length;
}
const value = (file: SyncItems, n: number) =>
  file[`b|${name(n)}`]?.v as Record<string, unknown> | undefined;
const saved = () => library.ebookLibrary().map((ebook) => sharedBookName(ebook));
const phoneSets = (file: SyncItems, n: number, change: Record<string, unknown>) => {
  clock += 1000;
  const none = { title: `Book ${n}`, author: "Somebody", saved: false, fav: false, later: false };
  file[`b|${name(n)}`] = { at: clock, v: { ...none, ...value(file, n), ...change } as never };
};

test("two devices share their books, and then nothing more is written", () => {
  const file: SyncItems = {};
  const a: Device = {};
  const b: Device = {};
  use(a);
  library.toggleEBookLibrary(gutenberg(1));
  assert.equal(round(file), 1);
  assert.deepEqual(value(file, 1), {
    title: "Book 1",
    author: "Somebody",
    saved: true,
    fav: false,
    later: false,
  });
  use(b);
  library.toggleEBookFavorite(gutenberg(2));
  assert.equal(round(file), 1);
  assert.deepEqual(saved(), [name(1)]);
  assert.equal(library.ebookLibrary()[0].id, gutenberg(1).id);
  assert.equal(round(file), 0);
  use(a);
  assert.equal(round(file), 0);
  assert.equal(library.ebookIsFavorite(gutenberg(2).id), true);
  assert.equal(round(file), 0);
});

test("a book taken off goes on every device, and can be saved again", () => {
  const file: SyncItems = {};
  const a: Device = {};
  const b: Device = {};
  use(a);
  library.toggleEBookLibrary(gutenberg(1));
  library.toggleEBookFavorite(gutenberg(1));
  round(file);
  use(b);
  round(file);
  library.toggleEBookLibrary(library.ebookLibrary()[0]);
  assert.equal(round(file), 1);
  assert.equal(value(file, 1)?.saved, false);
  assert.equal(value(file, 1)?.fav, true);
  assert.equal(round(file), 0);
  use(a);
  assert.equal(round(file), 0);
  assert.deepEqual(saved(), []);
  assert.equal(library.ebookIsFavorite(gutenberg(1).id), true);
  library.toggleEBookLibrary(gutenberg(1));
  assert.equal(round(file), 1);
  use(b);
  round(file);
  assert.deepEqual(saved(), [name(1)]);
});

test("the first round only adds", () => {
  use({});
  localStorage.setItem("harbor.ebook.library.v1", JSON.stringify([gutenberg(1), gutenberg(2)]));
  const file: SyncItems = {};
  phoneSets(file, 1, { fav: true });
  assert.equal(round(file), 2);
  assert.deepEqual(saved().sort(), [name(1), name(2)]);
  assert.equal(value(file, 1)?.saved, true);
  assert.equal(value(file, 1)?.fav, true);
  assert.equal(library.ebookIsFavorite(gutenberg(1).id), true);
});

test("lists that were lost here come back from the file, and never empty it", () => {
  use({});
  const file: SyncItems = {};
  library.toggleEBookLibrary(gutenberg(1));
  round(file);
  localStorage.removeItem("harbor.ebook.library.v1");
  assert.equal(round(file), 0);
  assert.deepEqual(saved(), [name(1)]);
  localStorage.clear();
  use({});
  assert.equal(round(file), 0);
  assert.deepEqual(saved(), [name(1)]);
});

test("a list that can't be read is not an empty one, and is kept", () => {
  use({});
  const file: SyncItems = {};
  library.toggleEBookLibrary(gutenberg(1));
  round(file);
  localStorage.setItem("harbor.ebook.library.v1.p1", '[{"id":"broken');
  const before = JSON.stringify(file);
  assert.equal(bookShelf.round(file, clock), null);
  assert.equal(JSON.stringify(file), before);
  library.toggleEBookLibrary(gutenberg(2));
  assert.equal(localStorage.getItem("harbor.ebook.library.v1.p1.damaged"), '[{"id":"broken');
  round(file);
  assert.deepEqual(saved().sort(), [name(1), name(2)]);
});

test("a change that never reached the file is sent again", () => {
  use({});
  const file: SyncItems = {};
  library.toggleEBookLibrary(gutenberg(1));
  round(file);
  library.toggleEBookLibrary(gutenberg(1));
  library.toggleEBookFavorite(gutenberg(2));
  assert.equal(Object.keys(bookShelf.round(file, clock)!).length, 2);
  // Not written. Meanwhile the phone changed something else about the second book.
  phoneSets(file, 2, { later: true });
  round(file);
  assert.equal(value(file, 1)?.saved, false);
  assert.equal(value(file, 2)?.fav, true);
  assert.equal(value(file, 2)?.later, true);
});

test("the later of two opposite changes counts", () => {
  use({});
  const file: SyncItems = {};
  library.toggleEBookLibrary(gutenberg(1));
  round(file);
  phoneSets(file, 1, { saved: false });
  round(file);
  assert.deepEqual(saved(), []);
  clock += 1000;
  library.toggleEBookLibrary(gutenberg(1));
  round(file);
  assert.equal(value(file, 1)?.saved, true);
});

test("a change here wins from a phone whose clock runs ahead", () => {
  use({});
  const file: SyncItems = {};
  phoneSets(file, 1, { saved: true });
  file[`b|${name(1)}`].at += 86_400_000;
  round(file);
  library.toggleEBookLibrary(library.ebookLibrary()[0]);
  assert.equal(round(file), 1);
  assert.equal(value(file, 1)?.saved, false);
  assert.equal(round(file), 0);
  assert.deepEqual(saved(), []);
});

test("a file that takes away far too much is not followed", () => {
  use({});
  const file: SyncItems = {};
  for (let n = 1; n <= 30; n += 1) library.toggleEBookLibrary(gutenberg(n));
  round(file);
  for (let n = 1; n <= 25; n += 1) phoneSets(file, n, { saved: false });
  assert.equal(round(file), 0);
  assert.equal(library.ebookLibrary().length, 30);
});

test("too many books taken off are held back, everything else goes on", () => {
  use({});
  const file: SyncItems = {};
  for (let n = 1; n <= 31; n += 1) library.toggleEBookLibrary(gutenberg(n));
  round(file);
  for (let n = 1; n <= 24; n += 1) phoneSets(file, n, { saved: false });
  phoneSets(file, 50, { saved: true });
  library.toggleEBookLibrary(gutenberg(60));
  library.toggleEBookFavorite(gutenberg(1));
  assert.equal(round(file), 2);
  assert.equal(value(file, 60)?.saved, true);
  assert.equal(value(file, 1)?.fav, true);
  assert.equal(value(file, 1)?.saved, false, "the other device is not overruled");
  assert.equal(saved().length, 33);
  assert.equal(round(file), 0);
  assert.equal(saved().length, 33, "still held back");
  // Out of it by hand: once few enough are left, those go too.
  for (let n = 2; n <= 6; n += 1) library.toggleEBookLibrary(gutenberg(n));
  round(file);
  assert.deepEqual(saved().sort(), [25, 26, 27, 28, 29, 30, 31, 50, 60].map(name));
  assert.equal(library.ebookIsFavorite(gutenberg(1).id), true);
});

test("what another person here saved stays out of someone's file", () => {
  const people = ["p1", "p2"];
  const first: SyncItems = {};
  const second: SyncItems = {};
  const mac: Device = {};
  use(mac, "p1", people);
  localStorage.setItem("harbor.ebook.library.v1", JSON.stringify([gutenberg(1)]));
  round(first);
  use(mac, "p2", people);
  library.toggleEBookLibrary(gutenberg(2));
  phoneSets(second, 3, { saved: true });
  round(second);
  assert.deepEqual(Object.keys(second).sort(), [`b|${name(2)}`, `b|${name(3)}`]);
  use(mac, "p1", people);
  assert.equal(round(first), 0);
  assert.deepEqual(Object.keys(first), [`b|${name(1)}`]);
  assert.deepEqual(saved(), [name(1)]);
  // Saved and taken off again by the one, it stays with the other.
  library.toggleEBookLibrary(gutenberg(2));
  assert.equal(round(first), 1);
  library.toggleEBookLibrary(gutenberg(2));
  assert.equal(round(first), 1);
  use(mac, "p2", people);
  assert.equal(round(second), 0);
  assert.equal(value(second, 2)?.saved, true);
  assert.equal(saved().includes(name(2)), true);
  // One that both saved stays with the one when the other takes it off elsewhere.
  phoneSets(second, 1, { saved: true });
  round(second);
  phoneSets(second, 1, { saved: false });
  round(second);
  assert.equal(saved().includes(name(1)), false);
  use(mac, "p1", people);
  round(first);
  assert.equal(saved().includes(name(1)), true);
});

test("books without a shared name stay on this device", () => {
  use({});
  const file: SyncItems = {};
  library.toggleEBookLibrary({
    ...gutenberg(1),
    id: "source:local%3Aabc:%2FUsers%2Fme%2Fbook.epub",
  });
  library.toggleEBookLibrary({ ...gutenberg(2), id: "source:opds%3Aabc:42" });
  library.toggleEBookLibrary({ ...gutenberg(3), title: "https://books.example/3" });
  round(file);
  assert.deepEqual(Object.keys(file), [`b|${name(3)}`]);
  assert.equal(JSON.stringify(file).includes("://"), false);
});

test("fields of a newer app stay in the file", () => {
  use({});
  const file: SyncItems = {};
  phoneSets(file, 1, { fav: true, stars: 4 });
  round(file);
  library.toggleEBookLibrary(library.favoriteEBooks()[0]);
  round(file);
  assert.equal(value(file, 1)?.stars, 4);
  assert.equal(value(file, 1)?.saved, true);
});

const read = (n: number, percent: number | undefined, profile = "p1") => {
  clock += 1000;
  applyEBookResume(profile, {
    bookId: gutenberg(n).id,
    resume: {
      chapterId: "c1",
      chapterTitle: "One",
      ...(percent !== undefined && { bookProgress: percent }),
      updatedAt: clock,
    },
  });
};
const place = (file: SyncItems, n: number) => (file[`bp|${name(n)}`]?.v as { p: number })?.p;

test("the place in a book travels, never back to the start by itself", () => {
  use({});
  const file: SyncItems = {};
  read(1, 40);
  read(2, undefined);
  read(3, 0);
  assert.equal(round(file), 1);
  assert.equal(place(file, 1), 0.4);
  assert.equal(round(file), 0);
  assert.equal(placeElsewhere("p1", gutenberg(1)), null);

  file[`bp|${name(1)}`] = { at: clock + 500, v: { p: 0.6 } };
  assert.equal(round(file), 0);
  assert.equal(placeElsewhere("p1", gutenberg(1))?.p, 0.6);
  file[`bp|${name(1)}`] = { at: clock + 500, v: { p: 0 } };
  round(file);
  assert.equal(placeElsewhere("p1", gutenberg(1))?.p, 0.6);

  read(1, 50);
  assert.equal(placeElsewhere("p1", gutenberg(1)), null);
  round(file);
  assert.equal(place(file, 1), 0.5);
});

test("opening a book without reading on does not hide or undo a place from elsewhere", () => {
  use({});
  const { id } = gutenberg(1);
  const open = (percent: number, chapterId = "c1") =>
    saveEBookResume("p1", id, {
      chapterId,
      chapterTitle: "One",
      chapterProgress: percent,
      bookProgress: percent,
    });
  const now = Date.now;
  try {
    Date.now = () => (clock += 1000);
    open(40);
    const file: SyncItems = {};
    round(file);
    file[`bp|${name(1)}`] = { at: clock + 500, v: { p: 0.6 } };
    round(file);
    open(40);
    round(file);
    assert.equal(place(file, 1), 0.6);
    assert.equal(placeElsewhere("p1", gutenberg(1))?.p, 0.6);
    open(41);
    round(file);
    assert.equal(place(file, 1), 0.41);
    assert.equal(placeElsewhere("p1", gutenberg(1)), null);

    // A book that was never opened here.
    file[`bp|${name(2)}`] = { at: clock + 500, v: { p: 0.3 } };
    round(file);
    saveEBookResume("p1", gutenberg(2).id, {
      chapterId: "c1",
      chapterTitle: "One",
      chapterProgress: 0,
      bookProgress: 0,
    });
    assert.equal(placeElsewhere("p1", gutenberg(2))?.p, 0.3);
  } finally {
    Date.now = now;
  }
});

test("a place read after one from a clock that runs ahead still counts", () => {
  use({});
  const file: SyncItems = { [`bp|${name(1)}`]: { at: clock + 86_400_000, v: { p: 0.9 } } };
  round(file);
  assert.equal(placeElsewhere("p1", gutenberg(1))?.p, 0.9);
  read(1, 20);
  assert.equal(round(file), 1);
  assert.equal(place(file, 1), 0.2);
  assert.equal(placeElsewhere("p1", gutenberg(1)), null);
  assert.equal(round(file), 0);
  read(1, 25);
  assert.equal(round(file), 1);
  assert.equal(place(file, 1), 0.25);
});

test("a shared name gives the id this app uses, and the other way around", () => {
  for (const shared of [
    "gutenberg:1342",
    "archive:Some.Name-1",
    "unglue:81834",
    "openlibrary:OL66554W",
    "anilist:30013",
    "ln:some.plugin:book:7?page=1",
  ]) {
    const ebook = bookFromSharedName(shared, "Title", "Author");
    assert.ok(ebook, shared);
    assert.equal(sharedBookName(ebook), shared);
  }
  assert.equal(bookFromSharedName("later-app:1", "Title", ""), null);
  assert.equal(bookFromSharedName("gutenberg:01", "Title", ""), null);
});

test("a book from Open Library keeps the number of the work", async () => {
  (globalThis as { location?: unknown }).location ??= new URL("http://localhost/");
  const asked = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const answer = url.includes("openlibrary.org")
      ? {
          docs: [{ key: "/works/OL66554W", title: "Emma", ia: ["emma01"], ebook_access: "public" }],
        }
      : { response: { docs: [{ identifier: "emma01", title: "Emma" }] } };
    return new Response(JSON.stringify(answer));
  }) as typeof fetch;
  try {
    const { books } = await openLibraryBooksPage("emma", 0);
    assert.equal(books[0].work, "OL66554W");
    const id = `source:${encodeURIComponent(freeLibraryId("openlibrary"))}:emma01`;
    assert.equal(sharedBookName({ id, openLibraryWork: books[0].work }), "openlibrary:OL66554W");
    assert.equal(sharedBookName({ id }), null);
  } finally {
    globalThis.fetch = asked;
  }
});

/** A round in an app that is closed after so many writes. False when it was done before that. */
function closedAfter(writes: number, file: SyncItems): boolean {
  const real = localStorage.setItem;
  let left = writes;
  localStorage.setItem = (key, text) => {
    if (left-- > 0) real(key, text);
  };
  clock += 1000;
  bookShelf.round(structuredClone(file), clock);
  localStorage.setItem = real;
  return left < 0;
}

test("closed while books are placed, the later change on the other device still counts", () => {
  let tried = 0;
  for (const first of [true, false])
    for (let writes = 0; ; writes += 1) {
      const n = 500 + (tried += 1);
      const file: SyncItems = {};
      const b: Device = {};
      phoneSets(file, n, { saved: !first });
      use(b);
      round(file);
      phoneSets(file, n, { saved: first });
      const closed = closedAfter(writes, file);
      use({});
      use(b);
      phoneSets(file, n, { saved: !first });
      round(file);
      round(file);
      const why = `${first ? "put on" : "taken off"}, closed after ${writes} writes`;
      assert.equal(value(file, n)?.saved, !first, why);
      assert.deepEqual(saved(), first ? [] : [name(n)], why);
      if (!closed) break;
    }
  assert.ok(tried > 5);
});
