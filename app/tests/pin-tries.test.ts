import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import { hashProfilePassword } from "../src/lib/profile-password.ts";

const PIN = "2468";
const hash = await hashProfilePassword(PIN);
let copy = 0;
/** The module as a new start of Pier loads it: only the storage is the same. */
const start = (): Promise<typeof import("../src/lib/pin-tries.ts")> =>
  import(`../src/lib/pin-tries.ts?start=${(copy += 1)}`);

const SECOND = 1000;
/** Pier has been open for this long. A test moves the clock alone with `mock.timers.setTime`. */
let running = 0;
mock.method(performance, "now", () => running);
const pass = (ms: number) => {
  running += ms;
  mock.timers.tick(ms);
};
const START = Date.UTC(2026, 11, 22, 8);
const wrong = async (pier: Awaited<ReturnType<typeof start>>, times: number) => {
  for (let i = 0; i < times; i += 1) assert.equal(await pier.tryPin("0000", hash), false);
};

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: START });
  localStorage.clear();
});

test("four wrong PINs cost nothing, the fifth 30 seconds, and even the right one waits then", async () => {
  const pier = await start();
  await wrong(pier, 4);
  assert.equal(pier.pinWait(hash), 0);
  await wrong(pier, 1);
  assert.equal(pier.pinWait(hash), 30 * SECOND);
  assert.equal(await pier.tryPin(PIN, hash), false);
  pass(30 * SECOND);
  assert.equal(await pier.tryPin(PIN, hash), true);
  await wrong(pier, 4);
  assert.equal(pier.pinWait(hash), 0, "the right PIN starts the count again");
});

test("each further wrong PIN waits longer, up to a quarter of an hour", async () => {
  const pier = await start();
  await wrong(pier, 5);
  const waits = [];
  for (let i = 0; i < 8; i += 1) {
    waits.push(pier.pinWait(hash) / SECOND);
    pass(pier.pinWait(hash));
    await wrong(pier, 1);
  }
  assert.deepEqual(waits, [30, 60, 120, 300, 900, 900, 900, 900]);
  pass(900 * SECOND);
  assert.equal(await pier.tryPin(PIN, hash), true, "a parent always gets in after the wait");
});

test("the wait goes on after a restart, and tries during it do not add to it", async () => {
  await wrong(await start(), 5);
  pass(10 * SECOND);
  const pier = await start();
  assert.equal(pier.pinWait(hash), 20 * SECOND);
  await wrong(pier, 10);
  assert.equal(pier.pinWait(hash), 20 * SECOND);
});

test("a clock set back keeps nobody out for longer than the wait itself", async () => {
  const pier = await start();
  await wrong(pier, 5);
  mock.timers.setTime(Date.UTC(2020, 0, 1));
  assert.equal(pier.pinWait(hash), 30 * SECOND);
  pass(30 * SECOND);
  assert.equal(await pier.tryPin(PIN, hash), true);
});

test("a clock set forward ends no wait and forgets no wrong PIN while Pier is open", async () => {
  for (const pier of [await start(), null]) {
    if (pier) await wrong(pier, 5);
    // The second time after a restart, with the clock changed once Pier is open.
    const open = pier ?? (await start());
    for (const ahead of [60 * SECOND, 48 * 3_600 * SECOND]) {
      mock.timers.setTime(START + ahead);
      assert.equal(open.pinWait(hash), 30 * SECOND);
      assert.equal(await open.tryPin(PIN, hash), false);
    }
    mock.timers.setTime(START);
  }
  const pier = await start();
  pass(30 * SECOND);
  mock.timers.setTime(START + 48 * 3_600 * SECOND);
  await wrong(pier, 1);
  assert.equal(pier.pinWait(hash), 60 * SECOND, "the count goes on");
});

test("known limit: a clock set forward ends the wait when Pier starts again", async () => {
  await wrong(await start(), 5);
  mock.timers.setTime(START + 60 * SECOND);
  assert.equal((await start()).pinWait(hash), 0);
});

test("a clock set back before a start costs one whole wait, not another at each start", async () => {
  await wrong(await start(), 5);
  mock.timers.setTime(Date.UTC(2020, 0, 1));
  assert.equal((await start()).pinWait(hash), 30 * SECOND);
  pass(20 * SECOND);
  assert.equal((await start()).pinWait(hash), 10 * SECOND);
});

test("the right PIN of one person counts for none of the others", async () => {
  const pier = await start();
  const other = await hashProfilePassword("1357");
  const check = pier.anyPinCheck([hash, other]);
  for (let i = 0; i < 4; i += 1) assert.equal(await check("0000"), false);
  assert.equal(await check("1357"), true);
  assert.equal(pier.pinWait(hash), 0);
  await wrong(pier, 1);
  assert.equal(pier.pinWait(hash), 30 * SECOND, "the four before still count");
});

test("wrong PINs are forgotten after a day", async () => {
  const pier = await start();
  await wrong(pier, 5);
  pass(25 * 3_600 * SECOND);
  await wrong(pier, 4);
  assert.equal(pier.pinWait(hash), 0);
});

test("a full disk is no way round the wait", async () => {
  const pier = await start();
  const set = localStorage.setItem;
  localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  try {
    await wrong(pier, 5);
    assert.equal(pier.pinWait(hash), 30 * SECOND);
  } finally {
    localStorage.setItem = set;
  }
});

for (const entry of ["null", "7", '{"wrong":9}', '{"wrong":"x","at":"y"}'])
  test(`a damaged entry (${entry}) neither stops Pier nor shuts a place for good`, async () => {
    localStorage.setItem("harbor.pin.tries.v1", `{"other":${entry},"${hash.slice(-12)}":${entry}}`);
    const pier = await start();
    assert.equal(await pier.tryPin("2468", hash), true);
    await wrong(pier, 5);
    assert.equal(pier.pinWait(hash), 30 * SECOND);
  });
