import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// A play that ends about where the last one did is no change for the sync. When another device did
// something with that show in between, it still is the last thing that happened (BUG 318).
const cw = await import("../src/lib/local-cw");
const { look, merge, pick, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const SHOW = "tt9";
const lines = syncLines({
  watching: () => cw.listLocalCw(undefined, ME),
  saveWatching: (entry: never) => cw.saveLocalCw(entry, ME),
  clearWatching: (id: string, at?: number) => cw.clearLocalCw(id, ME, { at }),
  takenOff: takenOffHere(() => ME),
  playing: () => null,
} as never).filter(({ key }) => key === "watch|");

type Disk = { rows: [string, string][] };
type Device = { disk: Disk; book: ReturnType<typeof readBook>; due: number };
const disk = (): Disk => ({
  rows: [
    [
      "harbor.profiles.v1",
      JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
    ],
  ],
});
const device = (on = disk()): Device => ({
  disk: on,
  book: readBook(null, Date.now()),
  due: Infinity,
});
function on<T>(one: Device, run: () => T): T {
  localStorage.clear();
  for (const [key, value] of one.disk.rows) localStorage.setItem(key, value);
  cw.forgetLocalCw();
  const got = run();
  one.disk.rows = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map(
    (key) => [key, localStorage.getItem(key)!],
  );
  return got;
}
const times = (book: Device["book"]) =>
  Object.fromEntries(Object.entries(book.items).map(([key, { at }]) => [key, at]));
const play = (one: Device, number: number) =>
  on(one, () => {
    cw.saveLocalCw(
      {
        id: SHOW,
        type: "series",
        name: SHOW,
        season: 1,
        episode: number,
        positionMs: 600_000,
        durationMs: 3_000_000,
        t: Date.now(),
      },
      ME,
    );
    look(one.book, lines, Date.now());
  });
const takeOff = (one: Device) =>
  on(one, () => {
    cw.clearLocalCw(SHOW, ME);
    look(one.book, lines, Date.now());
  });
const episode = (one: Device) =>
  on(one, () => cw.listLocalCw(undefined, ME).map((entry) => entry.episode))[0] ?? "-";

type Step = [who: string, what: number | "off" | "sync", seconds: number];

/** Every device tells the shared file 20 s after something was done there, as the app does. */
function day(way: "server" | "apps", names: string, steps: Step[]) {
  const file = readBook(null, Date.now());
  const server = disk();
  const all = Object.fromEntries(
    [...names].map((name) => [name, device(way === "server" && name !== "D" ? server : disk())]),
  );
  const sync = (one: Device) => {
    one.due = Infinity;
    on(one, () => {
      look(one.book, lines, Date.now());
      const theirs = pick(file, lines, times(one.book), () => true).items;
      merge(one.book, lines, theirs, Date.now());
      const ours = pick(one.book, lines, times(file), () => true).items;
      for (const [key, item] of Object.entries(ours)) file.items[key] = item;
    });
  };
  const wait = (ms: number) => {
    const end = Date.now() + ms;
    for (;;) {
      const next = Object.values(all).sort((a, b) => a.due - b.due)[0];
      if (next.due > end) break;
      mock.timers.setTime(next.due);
      sync(next);
    }
    mock.timers.setTime(end);
  };
  const everyone = () => {
    for (let round = 0; round < 3; round += 1)
      for (const one of Object.values(all)) {
        wait(60_000);
        sync(one);
      }
  };
  play(all.A, 1);
  everyone();
  wait(600_000);
  for (const [who, what, seconds] of steps) {
    wait(seconds * 1000);
    const one = all[who];
    if (what === "sync") {
      sync(one);
      continue;
    }
    if (what === "off") takeOff(one);
    else play(one, what);
    one.due = Math.min(one.due, Date.now() + 20_000);
  }
  wait(60_000);
  everyone();
  return Object.values(all).map(episode).join("");
}

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_790_000_000_000 }));
test.afterEach(() => mock.timers.reset());

// The shortest steps of each random day that went wrong, by its number.
const DAYS: [string, "server" | "apps", string, Step[], string][] = [
  [
    "6",
    "server",
    "ABCD",
    [
      ["C", 1, 66.4],
      ["D", "off", 4.6],
      ["A", 1, 18.6],
    ],
    "1111",
  ],
  [
    "11",
    "server",
    "ABD",
    [
      ["D", 2, 12.7],
      ["A", "sync", 25],
      ["B", "sync", 1],
      ["D", 1, 5.2],
      ["A", 2, 5.5],
    ],
    "222",
  ],
  [
    "16",
    "server",
    "ABCD",
    [
      ["D", 4, 75],
      ["C", 3, 11.2],
      ["D", 4, 5.4],
    ],
    "4444",
  ],
  [
    "31",
    "server",
    "ABD",
    [
      ["D", 2, 76.4],
      ["B", 4, 12.8],
      ["D", 2, 10.1],
    ],
    "222",
  ],
  [
    "34",
    "server",
    "ABCD",
    [
      ["C", 2, 39.2],
      ["A", "sync", 21],
      ["B", "sync", 1],
      ["D", "off", 18],
      ["A", 2, 10.2],
    ],
    "2222",
  ],
  [
    "35",
    "server",
    "ABCD",
    [
      ["D", 4, 9.9],
      ["C", 3, 29.2],
      ["D", 4, 26.6],
      ["A", "off", 17.5],
    ],
    "----",
  ],
  [
    "11",
    "apps",
    "ABD",
    [
      ["D", 2, 12.7],
      ["A", "sync", 26],
      ["D", 1, 5.2],
      ["A", 2, 5.5],
      ["B", "sync", 8.7],
    ],
    "222",
  ],
  [
    "21",
    "apps",
    "ABD",
    [
      ["B", 2, 6.3],
      ["A", "sync", 55.4],
      ["D", 4, 19.6],
      ["A", 2, 15.2],
    ],
    "222",
  ],
  [
    "21",
    "server",
    "ABD",
    [
      ["B", 2, 6.3],
      ["D", 4, 75],
      ["A", 2, 15.2],
      ["D", 4, 4.5],
    ],
    "444",
  ],
  [
    "29",
    "apps",
    "ABD",
    [
      ["B", 2, 25.7],
      ["A", "sync", 20],
      ["A", "off", 3.8],
      ["B", 2, 37],
    ],
    "222",
  ],
  [
    "51",
    "apps",
    "ABD",
    [
      ["A", 3, 27.5],
      ["B", 2, 30.7],
      ["A", 3, 15.4],
      ["D", "sync", 9],
      ["D", "off", 5.4],
    ],
    "---",
  ],
  [
    "53",
    "apps",
    "ABD",
    [
      ["D", 1, 67],
      ["A", 3, 36.5],
      ["B", 1, 8.4],
    ],
    "111",
  ],
  [
    "58",
    "apps",
    "ABD",
    [
      ["D", 4, 26.2],
      ["A", "sync", 58.7],
      ["B", 1, 3.8],
      ["A", 4, 10.3],
    ],
    "444",
  ],
];
for (const [number, way, names, steps, want] of DAYS)
  test(`day ${number}, ${way}, ${names.length}: the last thing done counts everywhere`, () => {
    assert.equal(day(way, names, steps), want);
  });
