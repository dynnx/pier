import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// A long answer comes in parts (BUG 508): what took an episode's place can come later than the
// removal of the episode it replaced, with the same time.
// Separate devices: each has its own storage and its own book. One clock for all of them.
const cw = await import("../src/lib/local-cw");
const lists = await import("../src/lib/custom-lists");
const { look, merge, pick, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const SHOW = "tt8";
const stores = {
  watching: () => cw.listLocalCw(undefined, ME),
  saveWatching: (entry: never) => cw.saveLocalCw(entry, ME),
  clearWatching: (id: string, at?: number) => cw.clearLocalCw(id, ME, { at }),
  lists: lists.readLists,
  putList: lists.putList,
  takenOff: takenOffHere(() => ME),
  playing: () => null,
};
const lines = syncLines(stores as never).filter(({ key }) => key === "watch|" || key === "list|");

type Device = { storage: [string, string][]; book: ReturnType<typeof readBook> };
const device = (): Device => ({
  storage: [
    [
      "harbor.profiles.v1",
      JSON.stringify({ activeId: ME, profiles: [{ id: ME, isPrimary: true }] }),
    ],
  ],
  book: readBook(null, Date.now()),
});
/** Runs something on this device, with its storage. */
function on<T>(at: Device, run: () => T): T {
  localStorage.clear();
  for (const [key, value] of at.storage) localStorage.setItem(key, value);
  cw.forgetLocalCw();
  const got = run();
  at.storage = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map(
    (key) => [key, localStorage.getItem(key)!],
  );
  return got;
}
/** What a person does there. The app looks right after that. */
const act = (one: Device, run: () => void) =>
  on(one, () => {
    run();
    look(one.book, lines, Date.now());
  });
const wait = (seconds: number) => mock.timers.tick(seconds * 1000);
const times = (one: Device) =>
  Object.fromEntries(Object.entries(one.book.items).map(([key, { at }]) => [key, at]));
/** Both give what the other one doesn't have yet. */
function sync(a: Device, b: Device) {
  for (const one of [a, b]) on(one, () => look(one.book, lines, Date.now()));
  const give = (from: Device, to: Device) =>
    on(from, () => pick(from.book, lines, times(to), () => true)).items;
  const [ofA, ofB] = [give(a, b), give(b, a)];
  on(b, () => merge(b.book, lines, ofA, Date.now()));
  on(a, () => merge(a.book, lines, ofB, Date.now()));
}
const play = (one: Device, episode: number, positionMs: number) =>
  act(one, () =>
    cw.saveLocalCw(
      {
        id: SHOW,
        type: "series",
        name: SHOW,
        season: 1,
        episode,
        positionMs,
        durationMs: 3_000_000,
        t: Date.now(),
      },
      ME,
    ),
  );
const episode = (one: Device) =>
  on(one, () => cw.listLocalCw(undefined, ME).find(({ id }) => id === SHOW)?.episode ?? null);

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_790_000_000_000 }));
test.afterEach(() => mock.timers.reset());

for (const goneFirst of [true, false])
  for (const knew of [true, false])
    test(`back to an episode the other still has, ${goneFirst ? "removal" : "episode"} first, the one between ${knew ? "known" : "unknown"} there`, () => {
      const [a, c, d] = [device(), device(), device()];
      play(a, 1, 600_000);
      wait(60);
      sync(a, c);
      sync(a, d);
      wait(120);
      play(c, 2, 700_000);
      if (knew) {
        wait(60);
        sync(a, c);
      }
      wait(600);
      play(c, 1, 900_000);
      wait(60);
      const items = on(c, () => pick(c.book, lines, times(a), () => true)).items;
      const parts = Object.entries(items).sort(
        ([, x], [, y]) => (Number(x.v !== null) - Number(y.v !== null)) * (goneFirst ? 1 : -1),
      );
      assert.equal(parts.length, 2);
      for (const [key, item] of parts) {
        wait(5);
        on(a, () => {
          merge(a.book, lines, { [key]: item }, Date.now());
          look(a.book, lines, Date.now());
        });
        // Another one hears of it in between.
        sync(a, d);
      }
      for (let round = 0; round < 3; round += 1) {
        wait(600);
        sync(a, c);
        sync(a, d);
      }
      assert.deepEqual([episode(a), episode(c), episode(d)], [1, 1, 1]);
      assert.deepEqual(times(a), times(c));
      assert.deepEqual(times(a), times(d));
    });

test("taken off by a person, an older episode still goes everywhere", () => {
  const [a, c] = [device(), device()];
  play(a, 1, 600_000);
  wait(60);
  sync(a, c);
  wait(60);
  play(c, 2, 700_000);
  wait(60);
  act(c, () => cw.clearLocalCw(SHOW, ME));
  wait(60);
  for (let round = 0; round < 3; round += 1) sync(a, c);
  assert.deepEqual([episode(a), episode(c)], [null, null]);
});
