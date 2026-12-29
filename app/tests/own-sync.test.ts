import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { Json, SyncItems } from "../src/lib/tv-link/sync";

let clock = 1_800_000_000_000;
Date.now = () => clock;
localStorage.setItem(
  "harbor.profiles.v1",
  JSON.stringify({ activeId: "p1", profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
);

const reminders = await import("../src/lib/reminders");
const ratings = await import("../src/lib/ratings/store");
const collections = await import("../src/lib/collections");
const { ownShelf, OWN_BEFORE_KEY } = await import("../src/lib/tv-link/own-store");
await collections.hydrateCollectionsFromDurable();

const file: SyncItems = {};
/** One sync of this device. Returns the keys it wrote. */
function round(): string[] {
  clock += 1000;
  const news = ownShelf.round(file, clock);
  Object.assign(file, news);
  return Object.keys(news);
}
/** Another device writes a line. */
function elsewhere(key: string, v: Json): void {
  clock += 1000;
  file[key] = { at: clock, v };
}
const ids = () =>
  reminders
    .listReminders()
    .map((entry) => entry.id)
    .sort();
const remind = (id: string, name = id) =>
  reminders.setReminder({
    id,
    name,
    type: "series",
    episodes: true,
    seasons: false,
    tone: "bell" as never,
    lastNotifiedAt: 1,
    createdAt: clock,
  });

test("reminders go both ways, and the sound stays on the device", () => {
  remind("tt1", "Harbor Lights");
  file["rem|tt2"] = {
    at: 5,
    v: { name: "North Pier", type: "movie", episodes: true, seasons: true },
  };
  assert.deepEqual(round(), ["rem|tt1"]);
  assert.deepEqual(ids(), ["tt1", "tt2"]);
  assert.deepEqual(file["rem|tt1"].v, {
    name: "Harbor Lights",
    type: "series",
    episodes: true,
    seasons: false,
  });
  assert.ok(localStorage.getItem(`${OWN_BEFORE_KEY}harbor.reminders.v1`), "a copy was kept");
  assert.deepEqual(round(), [], "then nothing more is written");
  elsewhere("rem|tt1", { name: "Harbor Lights", type: "series", episodes: false, seasons: true });
  assert.deepEqual(round(), []);
  assert.equal(reminders.getReminder("tt1")?.seasons, true);
  assert.equal(reminders.getReminder("tt1")?.tone, "bell");
});

test("a reminder taken off here goes everywhere, and one taken off there goes here", () => {
  reminders.removeReminder("tt1");
  assert.deepEqual(round(), ["rem|tt1"]);
  assert.equal(file["rem|tt1"].v, null);
  assert.deepEqual(round(), []);
  elsewhere("rem|tt2", null);
  assert.deepEqual(round(), []);
  assert.deepEqual(ids(), []);
  remind("tt1", "Harbor Lights");
  assert.deepEqual(round(), ["rem|tt1"], "and it can be set again");
  assert.deepEqual(ids(), ["tt1"]);
});

test("a store that can't be read takes no part, and is not taken for empty", () => {
  const text = localStorage.getItem("harbor.reminders.v1")!;
  localStorage.setItem("harbor.reminders.v1", '{"tt1":');
  assert.deepEqual(round(), []);
  assert.notEqual(file["rem|tt1"].v, null);
  localStorage.setItem("harbor.reminders.v1", text);
  localStorage.setItem("harbor.own.known.v1.p1.rem", "null");
  assert.deepEqual(round(), []);
  assert.deepEqual(ids(), ["tt1"]);
});

const rate = (itemKey: string, score: number, more = {}) =>
  ratings.setRatingLocal({
    itemKey,
    mediaType: "movie",
    score,
    title: "North Pier",
    updatedAt: clock,
    ...more,
  } as never);

test("a score travels without the review, and a review here stays", () => {
  rate("tt3", 8.5, { review: "My own words", spoiler: true });
  assert.deepEqual(round(), ["rate|tt3"]);
  assert.deepEqual(file["rate|tt3"].v, { score: 8.5, type: "movie", name: "North Pier" });
  assert.ok(!JSON.stringify(file).includes("My own words"));
  elsewhere("rate|tt3", { score: 4, type: "movie", name: "North Pier" });
  assert.deepEqual(round(), []);
  assert.equal(ratings.getRating("tt3")?.score, 4);
  assert.equal(ratings.getRating("tt3")?.review, "My own words");
  assert.deepEqual(round(), []);
  ratings.removeRatingLocal("tt3");
  assert.deepEqual(round(), ["rate|tt3"]);
  assert.equal(file["rate|tt3"].v, null);
});

test("an older score from the community does not undo a later one from another device", () => {
  rate("tt4", 6);
  round();
  const old = ratings.getRating("tt4")!;
  elsewhere("rate|tt4", { score: 9, type: "movie", name: "North Pier" });
  elsewhere("rate|tt5", { score: 7, type: "movie", name: "Rain" });
  round();
  const { toSend } = ratings.mergeServerRatings([old]);
  assert.equal(ratings.getRating("tt4")?.score, 9);
  assert.deepEqual(toSend, [], "and the one given elsewhere is not published from here");
});

const film = (id: string, name: string) => ({ id, type: "movie" as const, name });

test("collections go both ways, and what is only here stays here", () => {
  const id = collections.createCollection("Rainy days")!;
  collections.addToCollection(id, film("tt6", "Rain"));
  collections.addToCollection(id, { id: "manga-1", type: "manga", name: "Tides" } as never);
  collections.setCollectionDescription(id, "For Sundays");
  assert.deepEqual(round(), [`col|${id}`]);
  const sent = file[`col|${id}`].v as { items: Array<{ id: string }> };
  assert.deepEqual(
    sent.items.map((item) => item.id),
    ["tt6"],
  );
  assert.ok(!JSON.stringify(sent).includes("Sundays"));
  assert.deepEqual(round(), []);
  elsewhere(`col|${id}`, {
    name: "Wet days",
    items: [{ id: "tt7", type: "movie", name: "Fog", poster: "" }],
  });
  assert.deepEqual(round(), []);
  const held = collections.getCollection(id)!;
  assert.equal(held.name, "Wet days");
  assert.equal(held.description, "For Sundays");
  assert.deepEqual(held.items.map((item) => item.id).sort(), ["manga-1", "tt7"]);
  assert.deepEqual(round(), []);
  collections.deleteCollection(id);
  assert.deepEqual(round(), [`col|${id}`]);
  assert.equal(file[`col|${id}`].v, null);
});

test("too many reminders taken off elsewhere are held back, the rest goes on", () => {
  for (let n = 1; n <= 31; n++) remind(`tt9${n}`);
  round();
  for (let n = 1; n <= 24; n++) elsewhere(`rem|tt9${n}`, null);
  elsewhere("rem|tt8000", { name: "Fog", type: "movie", episodes: true, seasons: false });
  remind("tt8001", "Rain");
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(round(), ["rem|tt8001"], "what is set here still goes out");
    assert.ok(ids().includes("tt8000"), "and what is set elsewhere arrives");
    assert.ok(ids().includes("tt91"), "held back");
    assert.deepEqual(round(), [], "and the other device is not overruled");
    assert.equal(file["rem|tt91"].v, null);
    // Out of it by hand: once few enough are left, those go too.
    for (let n = 1; n <= 6; n++) reminders.removeReminder(`tt9${n}`);
    round();
  } finally {
    console.warn = warn;
  }
  assert.ok(!ids().includes("tt924"));
  assert.ok(ids().includes("tt931"));
  // One of those can be set again, here as well.
  remind("tt924");
  assert.deepEqual(round(), ["rem|tt924"]);
});

/** `count` lines from elsewhere arrive, and then all but `left` of them are taken off there. */
function heldBack(prefix: string, count: number, left: number, value: Json): void {
  for (let n = 0; n < count; n++) elsewhere(`${prefix}tt70${n}`, value);
  round();
  for (let n = 0; n < count - left; n++) elsewhere(`${prefix}tt70${n}`, null);
  round();
}

test("a held reminder or score set again as it was is told to the others (BUG 78)", () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const id of ids()) reminders.removeReminder(id);
    for (const { itemKey } of ratings.readRatings()) ratings.removeRatingLocal(itemKey);
    round();
    heldBack("rem|", 30, 5, { name: "Fog", type: "series", episodes: true, seasons: false });
    heldBack("rate|", 30, 5, { score: 7, type: "movie", name: "Fog" });
    clock += 5000;
    reminders.removeReminder("tt700");
    ratings.removeRatingLocal("tt700");
    clock += 5000;
    remind("tt700", "Fog");
    rate("tt700", 7, { title: "Fog" });
    // Chosen again without taking it off first.
    rate("tt701", 7, { title: "Fog" });
    assert.deepEqual(round().sort(), ["rate|tt700", "rate|tt701", "rem|tt700"]);
    assert.ok(file["rem|tt700"].v && file["rate|tt700"].v && file["rate|tt701"].v);
    assert.deepEqual(round(), []);
    assert.ok(ids().includes("tt702"), "the others are still held back");
    assert.equal(file["rem|tt702"].v, null, "and nobody is overruled");
    // Taken off elsewhere after that: this counts again.
    elsewhere("rate|tt700", null);
    assert.deepEqual(round(), []);
    assert.equal(file["rate|tt700"].v, null);
  } finally {
    console.warn = warn;
  }
});

test("collections that are held back take no room from new ones (BUG 77)", () => {
  const warn = console.warn;
  console.warn = () => {};
  const list = (name: string): Json => ({
    name,
    items: [{ id: "tt6", type: "movie", name: "Rain", poster: "" }],
  });
  const here = () => collections.collectionsToSync()!.held.map((entry) => entry.id);
  try {
    for (const id of here()) collections.deleteCollection(id);
    round();
    heldBack("col|", 24, 2, list("Rain"));
    assert.equal(here().length, 24, "held back");
    for (let n = 0; n < 23; n++) elsewhere(`col|new${n}`, list("Fog"));
    assert.deepEqual(round(), []);
    assert.equal(here().filter((id) => id.startsWith("new")).length, 22, "24 that count, no more");
    assert.deepEqual(round(), []);
    assert.equal(here().length, 46);
  } finally {
    console.warn = warn;
  }
});

test("a second person's file gets none of what belongs to the first", () => {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: "p2", profiles: [{ id: "p1", isPrimary: true }, { id: "p2" }] }),
  );
  const news = ownShelf.round({}, clock);
  assert.deepEqual(
    Object.keys(news).filter((key) => key.startsWith("rem|")),
    [],
  );
});
