import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import { claimCastSession } from "../src/lib/cast-ownership";
import { CastTime } from "../src/lib/cast-time";
import {
  pageCastEnded,
  pageCastHeard,
  pageCastLeft,
  pageCastSource,
  pageCastStarted,
} from "../src/lib/page-cast";

/** What Pier's server says about the cast of this browser. */
let there: { position_sec: number; player_state: string } | null = null;
let refuses = false;
let stops = 0;
let clock = 0;
let used = 0;
let limit = Infinity;

beforeEach(() => {
  localStorage.clear();
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
  pageCastEnded();
  [there, refuses, stops, used, limit] = [null, false, 0, 0, Infinity];
  clock = new Date(2026, 11, 22, 12).getTime();
  const fetch = async (path: string) => {
    if (path !== "/api/cast/stop") return Response.json({ status: there });
    stops++;
    if (refuses) return Response.json({ error: "no" }, { status: 502 });
    there = null;
    return Response.json({ ok: true });
  };
  const server = { page: "p", version: "1", ffmpeg: true };
  (globalThis as { window?: unknown }).window = { __HARBOR_SERVER__: server, fetch };
});

const film = { title: "A", position: 0, live: false };
const open = () => {
  const time = new CastTime(pageCastSource, () => clock, () => clock);
  return async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      clock += 1000;
      mock.timers.tick(1000);
      time.tick({
        child: "kid",
        watching: null,
        left: () => limit - used,
        count: (_, more) => (used += more),
      });
      for (let n = 0; n < 5; n++) await new Promise<void>((done) => setImmediate(done));
    }
  };
};
const near = (is: number, want: number) => assert.ok(Math.abs(is - want) <= 8, `${is}, not ${want}`);

test("the player closed but the TV wasn't told to stop: it counts, and is told again", async () => {
  const pass = open();
  pageCastStarted(film, 3600);
  pageCastHeard({ position: 5, playing: true });
  await pass(5);
  refuses = true;
  pageCastLeft();
  await pass(20);
  near(used, 25);
  assert.equal(stops, 1);
  refuses = false;
  await pass(20);
  assert.equal(stops, 2);
  const before = used;
  await pass(30);
  assert.equal(used, before);
});

test("the player closed and the TV stopped: nothing more counts", async () => {
  const pass = open();
  pageCastStarted(film, 3600);
  await pass(5);
  pageCastEnded();
  await pass(60);
  assert.deepEqual([used, stops], [4, 0]);
});

test("a closed browser tab: the server knows where the film is, and stops it at the limit", async () => {
  pageCastStarted(film, 3600);
  await open()(5);
  pageCastEnded();
  there = { position_sec: 600, player_state: "PLAYING" };
  clock += 700_000;
  limit = 620;
  const pass = open();
  await pass(3);
  near(used, 604);
  for (let i = 0; i < 6; i++) {
    there = there && { ...there, position_sec: there.position_sec + 5 };
    await pass(5);
  }
  assert.deepEqual([used, stops, there], [620, 1, null]);
});

test("music that takes the speaker over ends the film's count", async () => {
  pageCastStarted(film, 3600);
  await open()(5);
  pageCastEnded();
  there = { position_sec: 10, player_state: "PLAYING" };
  const pass = open();
  await pass(3);
  await claimCastSession("music", async () => {});
  assert.equal(stops, 1);
  there = { position_sec: 1, player_state: "PLAYING" };
  const before = used;
  await pass(30);
  assert.equal(used, before);
});
