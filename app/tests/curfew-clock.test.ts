import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { JSDOM } from "jsdom";

const { window } = new JSDOM("", { url: "https://fixture.invalid" });
let since = 5_000;
const native = {
  __TAURI_INTERNALS__: {
    invoke: async (name: string) => {
      if (name !== "time_since_start") throw new Error(`no ${name}`);
      return Math.floor(since);
    },
  },
};
Object.assign(globalThis, { window, localStorage: window.localStorage });

// The device's clock, which anybody can set, and the time that really goes by.
let clock = 0;
let run = 0;
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...given: []) {
    super(...((given.length ? given : [clock]) as []));
  }
  static override now = () => clock;
} as DateConstructor;
performance.now = () => run;

const HOUR = 3_600_000;
const pass = (ms: number) => {
  clock += ms;
  run += ms;
  since += ms / 1000;
};
/** The page's own time stands still in it, the device's doesn't. */
const sleep = (ms: number) => {
  clock += ms;
  since += ms / 1000;
};
const setClock = (day: number, hour: number) => {
  clock = new RealDate(2026, 11, day, hour).getTime();
};

let starts = 0;
type Curfew = typeof import("../src/lib/curfew.ts");
/** Pier as it starts: it knows only what is stored. */
async function start() {
  starts += 1;
  const time = await import("../src/lib/running-time.ts");
  const curfew = (await import(`../src/lib/curfew.ts?start=${starts}`)) as Curfew;
  await time.lookAtRunningTime();
  return { ...curfew, look: time.lookAtRunningTime };
}
const used = { seconds: 1800, unlocked: false };

beforeEach(() => {
  localStorage.clear();
  Object.assign(window, native);
  setClock(21, 18);
  since = 5_000;
});

test("where nothing tells the running time, the clock decides, but going back gives nothing", async () => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  const pier = (await import("../src/lib/curfew.ts?plain=1" as string)) as Curfew;
  pier.saveCurfew("sis", { date: "2026-12-21", ...used });
  setClock(20, 12);
  assert.equal(pier.loadCurfew("sis").seconds, 1800);
  setClock(21, 9);
  assert.equal(pier.loadCurfew("sis").seconds, 0);
});

test("what is read before the running time is known is not dated back", async () => {
  const kept = JSON.stringify({ date: "2026-12-21", ...used });
  localStorage.setItem("harbor.curfew.kid", kept);
  clock = new RealDate(2026, 2, 3).getTime();
  const pier = (await import("../src/lib/curfew.ts?early=1" as string)) as Curfew;
  assert.equal(pier.loadCurfew("kid").seconds, 1800);
  assert.equal(localStorage.getItem("harbor.curfew.kid"), kept);
});

test("moving the date gives no new day while Pier is open, forward or back", async () => {
  const pier = await start();
  for (const id of ["kid", "sis"]) pier.saveCurfew(id, { date: "2026-12-21", ...used });
  assert.equal(pier.curfewLeft(pier.loadCurfew("kid"), 30), 0);
  for (const [day, hour] of [
    [22, 18],
    [25, 1],
    [20, 9],
    [-400, 9],
    [22, 9],
    [21, 18],
  ]) {
    setClock(day, hour);
    await pier.look();
    pass(60_000);
    assert.equal(pier.curfewLeft(pier.loadCurfew("kid"), 30), 0, `the ${day}th`);
  }
  setClock(23, 18);
  assert.equal(pier.curfewLeft(pier.loadCurfew("sis"), 30), 0, "a child who comes in only then");
});

test("midnight still brings a new day, also after a night asleep", async () => {
  for (const night of [pass, sleep]) {
    localStorage.clear();
    setClock(21, 18);
    const pier = await start();
    pier.saveCurfew("kid", { date: "2026-12-21", ...used });
    pier.loadCurfew("kid");
    pass(5.9 * HOUR);
    await pier.look();
    assert.equal(pier.loadCurfew("kid").seconds, 1800);
    night(0.2 * HOUR);
    await pier.look();
    assert.deepEqual(pier.loadCurfew("kid"), { date: "2026-12-22", seconds: 0, unlocked: false });
    pier.saveCurfew("kid", { date: "2026-12-22", ...used });
    night(23.7 * HOUR);
    await pier.look();
    assert.equal(pier.loadCurfew("kid").seconds, 1800, "the whole next day");
    night(0.2 * HOUR);
    await pier.look();
    assert.equal(pier.loadCurfew("kid").seconds, 0);
  }
});

test("a clock that was ahead is no new day when it is put back, and no lock until then", async () => {
  localStorage.setItem("harbor.curfew.kid", JSON.stringify({ date: "2030-1-1", ...used }));
  let pier = await start();
  assert.deepEqual(
    [pier.loadCurfew("kid").date, pier.loadCurfew("kid").seconds],
    ["2026-12-21", 1800],
  );
  setClock(22, 8);
  pier = await start();
  assert.equal(pier.loadCurfew("kid").seconds, 0, "the next morning");
});

test("a clock that is years behind when Pier starts is believed once it is right", async () => {
  clock = new RealDate(1970, 0, 1, 0, 5).getTime();
  const pier = await start();
  pier.saveCurfew("kid", { date: "1970-1-1", ...used });
  pier.loadCurfew("kid");
  setClock(21, 23);
  assert.deepEqual(pier.loadCurfew("kid"), { date: "2026-12-21", seconds: 0, unlocked: false });
  pier.saveCurfew("kid", { date: "2026-12-21", ...used });
  pass(1.1 * HOUR);
  assert.equal(pier.loadCurfew("kid").date, "2026-12-22");
});

test("a television that starts with an old date gives no day too many and none too few", async () => {
  for (const old of [new RealDate(2026, 2, 3), new RealDate(1970, 0, 1)]) {
    for (const [day, seconds] of [
      [21, 1800],
      [22, 0],
    ]) {
      since = 20;
      clock = old.getTime();
      localStorage.setItem("harbor.curfew.kid", JSON.stringify({ date: "2026-12-21", ...used }));
      const pier = await start();
      assert.equal(pier.loadCurfew("kid").seconds, 1800, "before it has the time");
      pass(10_000);
      setClock(day, 9);
      await pier.look();
      const rec = pier.loadCurfew("kid");
      assert.deepEqual([rec.date, rec.seconds], [`2026-12-${day}`, seconds]);
    }
  }
});

test("a day that is an hour longer ends at midnight too", async () => {
  const at = (day: number, hour: number) => new RealDate(2026, 10, day, hour, 30).getTime();
  clock = new RealDate(2026, 9, 31, 18).getTime();
  const pier = await start();
  pier.loadCurfew("kid");
  for (const [day, hour] of [
    [1, 23],
    [2, 0],
    [2, 23],
    [3, 0],
  ]) {
    pass(at(day, hour) - clock);
    await pier.look();
    assert.equal(pier.loadCurfew("kid").date, `2026-11-${day}`);
  }
});
