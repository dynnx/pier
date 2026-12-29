import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "./_localstorage-stub.ts";

// Separate devices: each has its own storage and its own book. One clock for all of them.
const cw = await import("../src/lib/local-cw");
const lists = await import("../src/lib/custom-lists");
const { look, merge, pick, readBook } = await import("../src/lib/tv-link/sync");
const { syncLines } = await import("../src/lib/tv-link/sync-lines");
const { takenOffHere } = await import("../src/lib/tv-link/taken-off-here");

const ME = "p1";
const FILM = "tt1";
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
const play = (one: Device, part = 0.1) =>
  act(one, () =>
    cw.saveLocalCw(
      {
        id: FILM,
        type: "movie",
        name: FILM,
        positionMs: 6_000_000 * part,
        durationMs: 6_000_000,
        t: Date.now(),
      },
      ME,
    ),
  );
const takeOff = (one: Device) => act(one, () => cw.clearLocalCw(FILM, ME));
const films = (one: Device) => on(one, () => cw.listLocalCw(undefined, ME).map(({ id }) => id));
/** A film all of them know. */
function known(...all: Device[]) {
  play(all[0]);
  for (let round = 0; round < 2; round += 1)
    for (const other of all.slice(1)) {
      wait(5);
      sync(all[0], other);
    }
  for (const one of all) assert.deepEqual(films(one), [FILM]);
  wait(60);
}

test.beforeEach(() => mock.timers.enable({ apis: ["Date"], now: 1_790_000_000_000 }));
test.afterEach(() => mock.timers.reset());

test("taken off and played again: stays, when the other heard of the removal after the play", () => {
  const [a, b] = [device(), device()];
  known(a, b);
  takeOff(a);
  // What was asked for before the play, and arrives after it.
  const removal = on(a, () => pick(a.book, lines, times(b), () => true)).items;
  wait(1);
  play(a);
  wait(1);
  on(b, () => merge(b.book, lines, removal, Date.now()));
  assert.deepEqual(films(b), []);
  wait(20);
  for (let round = 0; round < 3; round += 1) sync(a, b);
  assert.deepEqual([films(a), films(b)], [[FILM], [FILM]]);
});

test("taken off and played again: stays, when the other heard of the removal before the play", () => {
  const [a, b] = [device(), device()];
  known(a, b);
  takeOff(a);
  wait(1);
  sync(a, b);
  assert.deepEqual(films(b), []);
  wait(1);
  play(a);
  wait(20);
  for (let round = 0; round < 3; round += 1) sync(a, b);
  assert.deepEqual([films(a), films(b)], [[FILM], [FILM]]);
});

test("played again on another device that knew of the removal, told later than a third heard it", () => {
  for (const away of [30, 20 * 60]) {
    const [a, b, c] = [device(), device(), device()];
    known(a, b, c);
    takeOff(a);
    sync(a, b);
    wait(2);
    play(b);
    wait(away);
    // The third one hears of the removal only now; the play is told after that.
    sync(a, c);
    assert.deepEqual(films(c), []);
    wait(5);
    for (let round = 0; round < 3; round += 1) {
      sync(a, b);
      sync(a, c);
    }
    assert.deepEqual([films(a), films(b), films(c)], [[FILM], [FILM], [FILM]]);
  }
});

test("a removal after the last play still wins, also when it is heard twenty minutes later", () => {
  const [a, b] = [device(), device()];
  known(a, b);
  play(b, 0.2);
  wait(2);
  takeOff(a);
  wait(20 * 60);
  for (let round = 0; round < 3; round += 1) sync(a, b);
  assert.deepEqual([films(a), films(b)], [[], []]);
});

test("a film another device says was finished goes from that moment", () => {
  const [a, b] = [device(), device()];
  known(a, b);
  const key = `watch|${FILM}|${FILM}`;
  const value = a.book.items[key].v as object;
  const at = Date.now();
  wait(1);
  play(a, 0.3);
  wait(1);
  on(b, () =>
    merge(b.book, lines, { [key]: { at, v: { ...value, position: 5_900 } } }, Date.now()),
  );
  assert.deepEqual(films(b), []);
  wait(20);
  for (let round = 0; round < 3; round += 1) sync(a, b);
  assert.deepEqual([films(a), films(b)], [[FILM], [FILM]]);
});

test("a list deleted on one device and changed on another after that stays", () => {
  const [a, b, c] = [device(), device(), device()];
  const put = (one: Device, name: string) =>
    act(one, () => lists.putList("mine", { name, items: [] }));
  const names = (one: Device) => on(one, () => lists.readLists().map(({ name }) => name));
  put(a, "Old");
  for (const other of [b, c, b]) sync(a, other);
  wait(60);
  act(a, () => lists.putList("mine", null));
  wait(2);
  put(b, "New");
  wait(20);
  sync(a, c);
  assert.deepEqual(names(c), []);
  for (let round = 0; round < 3; round += 1) {
    sync(b, c);
    sync(a, c);
  }
  assert.deepEqual([names(a), names(b), names(c)], [["New"], ["New"], ["New"]]);
});

const episode = (number: number) => ({
  id: "tt9",
  type: "series" as const,
  name: "tt9",
  season: 1,
  episode: number,
  positionMs: 600_000,
  durationMs: 3_000_000,
  t: Date.now(),
});
const episodes = (one: Device) =>
  on(one, () => cw.listLocalCw(undefined, ME).map((entry) => entry.episode));

test("the next episode in two parts: the one before it goes, never the whole show", () => {
  // The app looks in the same moment, or a little later. Between the parts B looks, or doesn't.
  for (const late of [0, 3])
    for (const looks of [true, false])
      for (const goneFirst of [true, false]) {
        const what = `${late} s, ${looks ? "with" : "without"} a look, gone first: ${goneFirst}`;
        const [a, b] = [device(), device()];
        act(a, () => cw.saveLocalCw(episode(1), ME));
        wait(5);
        sync(a, b);
        assert.deepEqual(episodes(b), [1], what);
        wait(60);
        on(a, () => cw.saveLocalCw(episode(2), ME));
        wait(late);
        const items = on(a, () => {
          look(a.book, lines, Date.now());
          return pick(a.book, lines, times(b), () => true).items;
        });
        const parts = Object.entries(items).sort(
          ([, x], [, y]) => (Number(x.v !== null) - Number(y.v !== null)) * (goneFirst ? 1 : -1),
        );
        assert.equal(parts.length, 2, what);
        for (const [key, item] of parts) {
          wait(1);
          on(b, () => {
            merge(b.book, lines, { [key]: item }, Date.now());
            if (looks) look(b.book, lines, Date.now());
          });
        }
        assert.deepEqual(episodes(b), [2], what);
        wait(20);
        for (let round = 0; round < 3; round += 1) sync(a, b);
        assert.deepEqual([episodes(a), episodes(b)], [[2], [2]], what);
      }
});

test("a show taken off in two parts with a play of before that stays off", () => {
  const [a, b] = [device(), device()];
  act(a, () => cw.saveLocalCw(episode(1), ME));
  wait(5);
  sync(a, b);
  wait(60);
  act(a, () => cw.saveLocalCw(episode(2), ME));
  const played = on(a, () => pick(a.book, lines, times(b), () => true)).items;
  wait(2);
  act(a, () => cw.clearLocalCw("tt9", ME));
  sync(a, b);
  assert.deepEqual(episodes(b), []);
  on(b, () => merge(b.book, lines, played, Date.now()));
  for (let round = 0; round < 3; round += 1) sync(a, b);
  assert.deepEqual([episodes(a), episodes(b)], [[], []]);
});
