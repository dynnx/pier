import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  addNotes,
  dropNote,
  newNote,
  NOTE_CHARS,
  NOTES_ALL,
  NOTES_EACH,
  notesBody,
  notesLink,
  notesPlace,
  NoteWatch,
  packNotes,
  readNotes,
  samePlace,
  savedNotes,
  TITLES_KEPT,
  unpackNotes,
  type FriendNote,
  type NotesSet,
} from "../src/lib/together/notes";
import {
  allNotes,
  answerNotes,
  receiveNotes,
  removeNotes,
  saveNotes,
  setPlaying,
  openNotesOf,
} from "../src/lib/together/notes-store";
import { carried, carry } from "../src/lib/together/carry";
import { clearRooms, party, until } from "./helpers/simple-room";

afterEach(clearRooms);
const memory = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    key: (n: number) => [...memory.keys()][n] ?? null,
    get length() {
      return memory.size;
    },
  },
});
Object.assign(globalThis, {
  window: Object.assign(globalThis.window ?? globalThis, {
    addEventListener() {},
    dispatchEvent() {},
  }),
});
const resetNotes = (profile: string) => {
  memory.clear();
  openNotesOf(null);
  openNotesOf(profile);
};
const note = (at: number, more: Partial<FriendNote> = {}): FriendNote => ({
  id: `note${String(at).replace(".", "p")}abc`,
  at,
  text: `At ${at}`,
  by: "Ben",
  ...more,
});
const film = { ...notesPlace(["tt0015324"])!, title: "Sherlock Jr." };
const setOf = (...notes: FriendNote[]): NotesSet => ({ ...film, saved: 1, notes });
const ids = (notes: readonly FriendNote[]) => notes.map((n) => n.at);

test("a note shows when its moment comes, once, and never before", () => {
  const watch = new NoteWatch();
  const notes = [note(10), note(12.5)];
  const seen: [number, number[]][] = [];
  for (let now = 9; now < 14; now += 0.25) {
    const due = watch.step(notes, now);
    if (due.length) seen.push([now, ids(due)]);
  }
  assert.deepEqual(seen, [
    [10, [10]],
    [12.5, [12.5]],
  ]);
  watch.step(notes, 9);
  assert.deepEqual(watch.step(notes, 10), [], "not again after going back");
});

test("jumping over a note does not throw it at the screen, and before it nothing is told", () => {
  const watch = new NoteWatch();
  const notes = [note(100), note(500), note(900)];
  watch.step(notes, 50);
  assert.deepEqual(watch.open(notes), { read: [], ahead: 3 });
  assert.deepEqual(watch.step(notes, 600), []);
  assert.equal(watch.open(notes).ahead, 3, "sliding along the bar is not watching");
  watch.step(notes, 600.3);
  assert.deepEqual(ids(watch.open(notes).read), [100, 500]);
  watch.step(notes, 20);
  assert.equal(watch.open(notes).ahead, 1, "what was reached stays readable");
});

test("resuming in the middle shows nothing old", () => {
  const watch = new NoteWatch();
  assert.deepEqual(watch.step([note(5), note(60)], 60.4), []);
  assert.deepEqual(new NoteWatch().step([note(60)], 60), [note(60)]);
});

test("a note from someone just behind still shows, an old one only waits in the list", () => {
  const watch = new NoteWatch();
  assert.deepEqual(watch.late([note(1)]), []);
  watch.step([], 100);
  assert.deepEqual(ids(watch.late([note(95), note(40), note(130)])), [95]);
  assert.deepEqual(watch.late([note(95)]), []);
  assert.deepEqual(ids(watch.step([note(130)], 100.2)), []);
});

test("your own notes never pop up", () => {
  const watch = new NoteWatch();
  const mine = note(10, { mine: true });
  watch.step([mine], 9.9);
  assert.deepEqual(watch.step([mine], 10.1), []);
  assert.deepEqual(watch.late([mine]), []);
  assert.deepEqual(new NoteWatch().open([mine]).read, [mine]);
});

test("only titles everybody knows can have notes", () => {
  assert.equal(notesPlace(["local:/Users/me/film.mkv", "https://x/y", 5, null]), null);
  assert.deepEqual(notesPlace(["x", "tt0015324", "tt0015324"], 1, 2), {
    ids: ["tt0015324"],
    season: 1,
    episode: 2,
  });
  const a = notesPlace(["tmdb:tv:5", "tt0015324"], 1, 2)!;
  assert.equal(samePlace(a, notesPlace(["tt0015324"], 1, 2)!), true);
  assert.equal(samePlace(a, notesPlace(["tt0015324"], 1, 3)!), false);
  assert.equal(samePlace(a, notesPlace(["tt0015324"])!), false);
});

test("a link and a file bring your notes to a friend, and only yours", () => {
  const set = setOf(note(1), note(2, { mine: true, by: "Ana", text: "Watch the clock 🔥" }));
  const packed = packNotes(set, "Ana");
  for (const way of [notesLink(packed)!, packed, `Look! ${notesLink(packed)} haha`]) {
    const got = unpackNotes(way)!;
    assert.equal(got.by, "Ana");
    assert.equal(got.title, "Sherlock Jr.");
    assert.deepEqual(
      got.notes.map((n) => [n.at, n.text, n.by, n.mine]),
      [[2, "Watch the clock 🔥", "Ana", undefined]],
    );
  }
  for (const bad of ["", "hello", "harbor://notes?n=", "pier1.notes.e30", "pier1.night.e30"])
    assert.equal(unpackNotes(bad), null);
});

test("too many notes for a link still fit the file", () => {
  const many = Array.from({ length: NOTES_EACH }, (_, n) =>
    newNote(n, "日本語".repeat(60), "Ana")!,
  );
  const packed = packNotes(setOf(...many), "Ana");
  assert.equal(notesLink(packed), null);
  const got = unpackNotes(packed)!;
  assert.equal(got.notes.length, NOTES_EACH);
  assert.equal([...got.notes[0].text].length, NOTE_CHARS);
});

test("whatever a stranger sends stays small, plain and in its place", () => {
  const evil = readNotes(
    {
      ids: ["tt0015324"],
      by: "<b>\u202Eadmin</b>".repeat(20),
      title: "x".repeat(9_000),
      notes: [
        {
          id: "aaaaaa",
          at: 1,
          text: "<img src=x onerror=alert(1)>\n\n\u0007line",
          mine: true,
          by: "Ana",
        },
        { id: "aaaaaa", at: 2, text: "same id" },
        { id: "../../x", at: 1, text: "bad id" },
        { id: "bbbbbb", at: -5, text: "before" },
        { id: "cccccc", at: Infinity, text: "never" },
        { id: "dddddd", at: "3", text: "text time" },
        { id: "eeeeee", at: 3, text: " \u200B " },
        { id: "ffffff", at: 3, text: { toString: () => "x" } },
        null,
        ...Array.from({ length: 5_000 }, (_, n) => ({
          id: `many${n}zz`,
          at: n,
          text: "y".repeat(9_000),
        })),
      ],
    },
    "Ben",
  )!;
  assert.equal(evil.by, "Ben", "the room says who it is, not the message");
  assert.ok(evil.notes.length <= NOTES_EACH);
  assert.equal(evil.notes[0].text, "<img src=x onerror=alert(1)> line");
  assert.equal(evil.notes[0].mine, undefined);
  assert.equal(evil.notes[0].by, "Ben");
  assert.ok(evil.notes.every((n) => [...n.text].length <= NOTE_CHARS && n.at >= 0));
  assert.ok(evil.title.length <= 160);
  assert.equal(readNotes({ ids: ["http://x"], notes: [note(1)] }), null);
  assert.equal(readNotes({ ids: "tt0015324", notes: [note(1)] }), null);
  assert.equal(readNotes({ ids: ["tt0015324"], notes: "x" }), null);
});

test("notes add up without doubles, and nobody can write over yours", () => {
  const mine = note(5, { mine: true, by: "Ana" });
  let sets = addNotes([], film, [mine], 1);
  const same = addNotes(sets, film, [note(5, { text: "changed" })], 2);
  assert.equal(same, sets, "nothing new, nothing to save");
  sets = addNotes(sets, film, [note(7), note(3)], 3);
  assert.deepEqual(ids(sets[0].notes), [3, 5, 7]);
  assert.equal(sets[0].notes[1].text, mine.text);
  // One person can't fill it up for the others.
  const flood = Array.from({ length: 300 }, (_, n) => note(1000 + n, { by: "Flood" }));
  sets = addNotes(sets, film, flood, 4);
  assert.equal(sets[0].notes.filter((n) => n.by === "Flood").length, NOTES_EACH);
  for (let person = 0; person < 9; person++)
    sets = addNotes(
      sets,
      film,
      flood.map((n) => ({ ...n, id: `${n.id}${person}`, by: `P${person}` })),
      5,
    );
  assert.equal(sets[0].notes.length, NOTES_ALL);
  assert.ok(sets[0].notes.some((n) => n.mine));
});

test("your own note always finds room", () => {
  const full = Array.from({ length: NOTES_ALL }, (_, n) => note(n, { by: `P${n % 4}` }));
  let sets = addNotes([], film, full, 1);
  assert.equal(sets[0].notes.length, NOTES_ALL);
  sets = addNotes(sets, film, [note(5000, { mine: true, by: "Ana" })], 2);
  assert.equal(sets[0].notes.length, NOTES_ALL);
  assert.ok(sets[0].notes.some((n) => n.mine));
});

test("of thousands of titles the ones with your own notes stay", () => {
  let sets = addNotes([], film, [note(5, { mine: true })], 0);
  for (let n = 0; n < 1_000; n++)
    sets = addNotes(sets, { ...notesPlace([`tt${1_000_000 + n}`])!, title: "x" }, [note(1)], n);
  assert.equal(sets.length, TITLES_KEPT + 1);
  assert.ok(sets.some((set) => samePlace(set, film)));
  assert.equal(sets[0].ids[0], "tt1000999");
});

test("taking a note away takes only that one, and an empty title goes", () => {
  const sets = [setOf(note(1), note(2, { mine: true }))];
  assert.deepEqual(ids(dropNote(sets, film, (n) => !!n.mine)[0].notes), [1]);
  assert.deepEqual(
    dropNote(sets, film, () => true),
    [],
  );
});

test("saved notes come back, damaged ones do not break the rest", () => {
  const sets = [setOf(note(1), note(2, { mine: true, by: "Ana" }))];
  assert.deepEqual(savedNotes(JSON.parse(JSON.stringify(sets))), sets);
  assert.deepEqual(
    savedNotes([
      null,
      5,
      { ids: ["x"], notes: [] },
      { ids: ["tt0015324"], notes: [null] },
      ...sets,
    ]),
    sets,
  );
  assert.deepEqual(savedNotes({ no: 1 }), []);
});

test("in a room the note arrives under the name the room gives, and private titles stay home", async () => {
  const { people } = await party("Ana", "Ben");
  const got: any[] = [];
  people[1].on((e: any) => {
    if (e.kind !== "draw") return;
    const c = carried(e.path);
    if (c?.kind === "notes") got.push(readNotes(c.body, e.name));
  });
  const mine = newNote(61.26, "Here!", "Somebody else")!;
  people[0].sendDraw("notes", "end", carry("notes", notesBody(setOf(note(3), mine))));
  await until("arrived", () => got.length > 0);
  assert.deepEqual(got[0].notes, [{ id: mine.id, at: 61.3, text: "Here!", by: "Ana" }]);
});

test("the room only fills titles that are open here or on in the room", () => {
  const send = (id: string) => ({
    ids: [id],
    season: null,
    episode: null,
    title: "x",
    notes: [note(1)],
  });
  resetNotes("p1");
  setPlaying(film);
  assert.equal(receiveNotes(send("tt0015324"), "Ben", null), true);
  assert.equal(receiveNotes(send("tt9999999"), "Ben", null), false);
  assert.equal(receiveNotes(send("tt9999999"), "Ben", notesPlace(["tt9999999"])), true);
  setPlaying(null);
  assert.equal(receiveNotes(send("tt0015324"), "Ben", null), false);
  assert.equal(allNotes().length, 2);
});

test("notes belong to one profile and are still there after a restart", () => {
  resetNotes("p1");
  saveNotes(film, [note(9, { mine: true, by: "Ana" })]);
  openNotesOf("p2");
  assert.deepEqual(allNotes(), []);
  openNotesOf("p1");
  assert.deepEqual(ids(allNotes()[0].notes), [9]);
  removeNotes(film, () => true);
  openNotesOf(null);
  openNotesOf("p1");
  assert.deepEqual(allNotes(), []);
});

test("without a profile that may have them, nothing is kept", () => {
  openNotesOf(null);
  setPlaying(film);
  assert.equal(receiveNotes({ ...film, notes: [note(1)] }, "Ben", film), false);
  saveNotes(film, [note(1)]);
  assert.deepEqual(allNotes(), []);
});

test("whoever opens the title asks, and gets only what the others wrote themselves", () => {
  resetNotes("p1");
  setPlaying(film);
  saveNotes(film, [note(9, { mine: true, by: "Ana" }), note(10)]);
  const ask = { ids: ["tt0015324"], season: null, episode: null, ask: true };
  const answer = answerNotes(ask, "ben", 10_000) as any;
  assert.deepEqual(
    answer.notes.map((n: FriendNote) => n.at),
    [9],
  );
  assert.equal(answer.ask, undefined, "an answer asks nothing back");
  assert.equal(answerNotes(ask, "ben", 10_500), null, "not on every knock");
  assert.ok(answerNotes(ask, "cleo", 10_500));
  assert.ok(answerNotes(ask, "ben", 20_000));
  assert.equal(answerNotes({ ...ask, ask: false }, "dan", 30_000), null);
  assert.equal(answerNotes({ ...ask, ids: ["tt1111111"] }, "dan", 30_000), null);
  assert.equal(answerNotes({ ...ask, ids: "x" }, "dan", 30_000), null);
  assert.equal(notesBody({ ...film, notes: [] }, true)!.hasOwnProperty("ask"), true);
});

test("what a friend sends never joins two titles, and removing one leaves the other", () => {
  const [a, b] = ["tt0000011", "tt0000022"].map((id) => ({ ...notesPlace([id])!, title: id }));
  const both = { ids: [...a.ids, ...b.ids], title: "Both", notes: [note(5)] };
  for (const link of [false, true]) {
    resetNotes("p1");
    setPlaying(a);
    saveNotes(b, [note(9, { mine: true })]);
    if (link) saveNotes({ ...both, season: null, episode: null }, both.notes);
    else receiveNotes(both, "Ben", null);
    saveNotes(a, [note(7, { mine: true })]);
    const at = (place: typeof a) => allNotes().filter((set) => set.ids.includes(place.ids[0]));
    assert.equal(at(a).length, 1);
    assert.equal(at(b).length, 1);
    assert.notEqual(at(a)[0], at(b)[0]);
    removeNotes(at(a)[0], () => true);
    assert.ok(
      at(b)[0].notes.some((n) => n.mine),
      "the own note in the other film stays",
    );
  }
});

test("friends can't fill the storage or push out one's own notes", () => {
  resetNotes("p1");
  for (let n = 0; n < 210; n++)
    saveNotes({ ...notesPlace([`tt10000${n}`])!, title: "Mine" }, [note(1, { mine: true })]);
  const long = "x".repeat(140);
  for (let n = 0; n < 200; n++)
    for (const by of ["a", "b", "c"]) {
      const place = { ...notesPlace([`tt20000${n}`])!, title: "Theirs" };
      const many = Array.from({ length: 40 }, (_, i) =>
        note(i, { id: `${by}noteid${i}`, by, text: long }),
      );
      saveNotes(place, many);
    }
  const kept = memory.get("harbor.friendnotes.v1.p1")!;
  assert.ok(kept.length < 700_000, `${kept.length}`);
  openNotesOf(null);
  openNotesOf("p1");
  assert.equal(allNotes().filter((set) => set.notes.some((n) => n.mine)).length, 210);
  assert.ok(
    allNotes().some((set) => set.ids[0] === "tt20000199"),
    "the newest from friends is there",
  );
});
