import assert from "node:assert/strict";
import { test } from "node:test";
import "./_localstorage-stub.ts";
import type { OwnChannel, OwnItem } from "../src/lib/own-channels/schedule";
import type { Meta } from "../src/lib/cinemeta";
const { slotAt, slotAfter, slotsBetween } = await import("../src/lib/own-channels/schedule");
const { endedAtOnce, giveUp, nextOn, startOf, tuneIn, unrecorded } =
  await import("../src/lib/own-channels/tune");
const { edited, followed, lookUp, titlesMark } = await import("../src/lib/own-channels/build");

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 25, 14, 20);
const film = (id: string, m = 90): OwnItem => ({ i: id, t: "movie", n: id, m });
const make = (items: OwnItem[], extra: Partial<OwnChannel> = {}): OwnChannel => ({
  id: "abc123",
  name: "Evenings",
  seed: 5,
  count: false,
  source: { kind: "titles" },
  lineups: [{ since: NOW - 2 * DAY, order: "mixed", items, made: NOW - 2 * DAY }],
  at: NOW - 2 * DAY,
  ...extra,
});
const five = make(["tt1", "tt2", "tt3", "tt4", "tt5"].map((id, i) => film(id, 80 + i * 13)));

test("tuning in lands on the minute that runs, also when the source took a while", () => {
  const tune = tuneIn(five, NOW)!;
  const slot = slotAt(five, NOW)!;
  assert.equal(tune.slot, slot.start);
  assert.equal(startOf(tune, NOW), NOW - slot.start);
  assert.equal(startOf(tune, NOW + 20_000), NOW + 20_000 - slot.start);
  assert.equal(startOf({ ...tune, at: 0 }, NOW), 0, "from the beginning");
});

test("the next title starts at its beginning when it is about time, and live after a long pause", () => {
  const slot = slotAt(five, NOW)!;
  const next = slotAfter(five, slot)!;
  const tune = tuneIn(five, NOW)!;
  const onTime = nextOn(five, tune, next.start + 4 * MIN)!;
  assert.deepEqual([onTime.slot, onTime.at], [next.start, 0]);
  const early = nextOn(five, tune, next.start - 15 * MIN)!;
  assert.deepEqual([early.slot, early.at], [next.start, 0]);
  const late = nextOn(five, tune, next.start + 30 * MIN)!;
  assert.deepEqual([late.slot, late.at], [next.start, undefined]);
  const nextDay = nextOn(five, tune, NOW + DAY)!;
  assert.equal(nextDay.slot, slotAt(five, NOW + DAY)!.start);
});

test("a title nobody has is passed over, and it ends when nothing plays", () => {
  let tune = tuneIn(five, NOW)!;
  const seen = [tune.slot];
  for (let i = 0; i < 20 && !giveUp(five, tune); i++) {
    tune = nextOn(five, tune, NOW + i * 1000, true)!;
    seen.push(tune.slot);
  }
  assert.equal(new Set(seen).size, seen.length, "never the same one twice");
  assert.equal(seen.length, 5, "one try for each title");
  const works = nextOn(five, tune, NOW)!;
  assert.equal(works.failed, undefined, "one that played starts the count again");
});

test("a channel changed or deleted while it plays goes on or stops", () => {
  const tune = tuneIn(five, NOW)!;
  assert.equal(nextOn(null, tune, NOW), null);
  const changed = make([film("tt9", 60)]);
  assert.equal(nextOn(changed, tune, NOW)!.slot > NOW - 60 * MIN, true);
});

test("a film shorter than thought is over when its minute is past the end", () => {
  assert.equal(endedAtOnce(95 * 60, 100 * 60), true);
  assert.equal(endedAtOnce(100 * 60, 40 * 60), false);
  assert.equal(endedAtOnce(0, 40 * 60), false, "not known yet");
});

test("what records watching gets no title from a channel that doesn't count", () => {
  const src = {
    meta: { id: "tt1", type: "movie", name: "Film" } as Meta,
    imdbId: "tt1",
    episode: { season: 1, episode: 2 },
    url: "https://example.test/a.mp4",
    title: "Film",
    ownChannel: { ...tuneIn(five, NOW)!, count: false },
  };
  const quiet = unrecorded(src);
  assert.equal(JSON.stringify(quiet).includes('"tt1"'), false);
  assert.equal(quiet.episode, undefined);
  assert.equal(quiet.suppressCloudSync, true);
  const counts = { ...src, ownChannel: { ...src.ownChannel, count: true } };
  assert.equal(unrecorded(counts), counts);
  const plain = { ...src, ownChannel: undefined };
  assert.equal(unrecorded(plain), plain);
});

const look = (over = {}) => ({
  meta: async (id: string) =>
    ({ id, type: "movie", name: id, runtime: id === "tt1" ? "1h 41min" : undefined }) as Meta,
  counts: async () =>
    [
      [0, 3],
      [1, 10],
      [2, 6],
    ] as [number, number][],
  season: async (_: Meta, season: number) =>
    Array.from({ length: season === 2 ? 6 : 10 }, (_, i) => ({
      season,
      episode: i + 1,
      airDate: season === 2 && i >= 2 ? "2099-01-01" : "2020-01-01",
    })),
  all: async () =>
    [1, 2, 3].map((episode) => ({ season: 1, episode, airDate: "2020-01-01", runtime: 23 })),
  ...over,
});
const title = (id: string, type: "movie" | "series") => ({ id, type, name: id });

test("lengths and episodes are looked up, and a length nobody knows is a marked guess", async () => {
  const { items } = await lookUp(
    [
      title("tt1", "movie"),
      title("tt2", "movie"),
      title("tt3", "series"),
      title("kitsu:4", "series"),
    ],
    look(),
  );
  assert.deepEqual(
    items.map((i) => [i.i, i.m, i.g ?? 0]),
    [
      ["tt1", 101, 0],
      ["tt2", 110, 1],
      ["tt3", 45, 1],
      ["kitsu:4", 23, 0],
    ],
  );
  assert.deepEqual(
    items[2].e,
    [
      [1, 10],
      [2, 2],
    ],
    "no specials and nothing that isn't out yet",
  );
  assert.deepEqual(items[3].e, [[1, 3]]);
});

test("without internet a known show stays as it was and an unknown one is named", async () => {
  const no = async () => {
    throw new Error("offline");
  };
  const known = new Map([
    [
      "tt3",
      { i: "tt3", t: "series" as const, n: "Show", m: 30, e: [[1, 4]] as [number, number][] },
    ],
  ]);
  const { items, left } = await lookUp(
    [title("tt3", "series"), title("tt4", "series")],
    look({ meta: no, counts: no, season: no, all: no }),
    { known },
  );
  assert.deepEqual(
    items.map((i) => i.i),
    ["tt3"],
  );
  assert.deepEqual(left, ["tt4"]);
});

test("a followed list changes the channel from the next day on, the same on two devices", async () => {
  const list = [title("tt1", "movie"), title("tt2", "movie")];
  const own = make([film("tt1", 101)], { source: { kind: "watchlist" }, seen: "old" });
  const a = (await followed(own, list, NOW, look()))!;
  const b = (await followed(own, list, NOW + 3 * 3_600_000, look()))!;
  assert.equal(a.seen, titlesMark(list));
  assert.deepEqual(slotsBetween(a, NOW, NOW + 3 * DAY), slotsBetween(b, NOW, NOW + 3 * DAY));
  const midnight = Date.UTC(2026, 9, 26);
  assert.deepEqual(slotsBetween(a, NOW, midnight), slotsBetween(own, NOW, midnight));
  assert.ok(slotsBetween(a, midnight + DAY, midnight + 3 * DAY).some((s) => s.item.i === "tt2"));
  assert.equal(await followed(a, list, NOW + 1000, look()), null, "nothing new");
});

test("a list that is empty or gone leaves the channel as it is", async () => {
  const own = make([film("tt1")], { source: { kind: "watchlist" }, seen: "old" });
  assert.equal(await followed(own, [], NOW, look()), null);
  assert.equal(await followed(own, null, NOW, look()), null);
});

test("devices that don't agree on a list don't keep changing the channel", async () => {
  const own = make([film("tt1")], { source: { kind: "watchlist" }, seen: "old" });
  const a = (await followed(own, [title("tt1", "movie"), title("tt2", "movie")], NOW, look()))!;
  assert.equal(await followed(a, [title("tt1", "movie")], NOW + 60_000, look()), null);
});

test("a show with one missing episode goes on with the next one", () => {
  const one = make([{ i: "tt3", t: "series", n: "Show", m: 30, e: [[1, 20]] }]);
  let tune = tuneIn(one, NOW)!;
  assert.equal(giveUp(one, tune), false);
  for (let i = 0; i < 30 && !giveUp(one, tune); i++) tune = nextOn(one, tune, NOW, true)!;
  assert.equal(tune.failed, 7, "but not for ever");
});

test("what a person changed elsewhere counts more than a look-up that came later", async () => {
  const shows = make([film("tt1", 101)], { at: NOW - 9 * DAY });
  shows.lineups[0].since = shows.lineups[0].made = NOW - 9 * DAY;
  const same = (await followed(shows, null, NOW, look()))!;
  assert.equal(same.at, shows.at + 1);
  const list = make([film("tt1", 101)], { source: { kind: "watchlist" }, seen: "old" });
  const next = (await followed(list, [title("tt1", "movie"), title("tt2", "movie")], NOW, look()))!;
  assert.equal(next.at, list.at + 1);
  assert.equal(edited(list, { order: "order", items: [film("tt1", 101)] }, NOW).at, NOW);
});

test("one title that can't be looked up doesn't stop new episodes or change the channel each time", async () => {
  const show: OwnItem = { i: "tt3", t: "series", n: "tt3", m: 30, e: [[1, 4]] };
  const gone = {
    counts: async (meta: Meta) => (meta.id === "tt9" ? [] : ([[1, 10]] as [number, number][])),
    all: async () => [],
  };
  const list = [title("tt3", "series"), title("tt9", "series")];
  const own = make([show], { source: { kind: "watchlist" }, seen: "old" });
  assert.equal(await followed(own, list, NOW, look(gone)), null);
  const week = (await followed(own, list, NOW + 6 * DAY, look(gone)))!;
  assert.deepEqual(week.lineups.at(-1)!.items[0].e, [[1, 10]]);
  assert.equal(await followed(week, list, NOW + 7 * DAY, look(gone)), null);
});

test("a known length stays when only a guess comes back", async () => {
  const known = new Map([
    ["tt3", { i: "tt3", t: "series", n: "Show", m: 22, e: [[1, 4]] } as OwnItem],
  ]);
  const { items } = await lookUp([title("tt3", "series")], look({ meta: async () => null }), {
    known,
    fresh: true,
  });
  assert.deepEqual([items[0].m, items[0].g], [22, undefined]);
  assert.equal(items[0].e!.length, 2);
});
