import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { CastTime, type CastSeen, type CastSource } from "../src/lib/cast-time.ts";

const NOON = new Date(2026, 11, 22, 12).getTime();
const tick = () => new Promise<void>((done) => setImmediate(done));

/** A house with one TV, one child and a clock that stands still until told. */
class House {
  running = 0;
  clock = NOON;
  used = 0;
  limit = Infinity;
  child: string | null = "kid";
  player = false;
  film: CastSeen | null = null;
  lost = false;
  stops = 0;
  asked = 0;
  answer: () => boolean = () => {
    throw new Error("silent");
  };
  endsWithPier = false;
  source: CastSource = {
    read: () => this.film,
    lost: () => this.lost,
    stop: async () => {
      this.stops++;
      this.film = null;
    },
    rejoin: async (media) => {
      this.asked++;
      const on = this.answer();
      this.lost = false;
      if (on) this.film = { ...film(this.at), media, word: ++this.word };
      return on;
    },
    endsWithPier: () => this.endsWithPier,
  };
  at = 0;
  word = 0;
  pier = this.open();

  open() {
    this.pier = new CastTime(
      this.source,
      () => this.running,
      () => this.clock,
    );
    return this.pier;
  }
  /** Pier is closed for this long; the TV is not. */
  async closedFor(seconds: number) {
    this.film = null;
    this.lost = false;
    this.running = 0;
    this.clock += seconds * 1000;
    this.open();
    await this.pass(2);
  }
  cast(more: Partial<CastSeen["media"]> = {}, duration = 3600) {
    this.film = { ...film(0, duration), word: ++this.word };
    this.film.media = { ...this.film.media, ...more };
  }
  /** The TV answers every second while Pier is open. */
  async pass(seconds: number) {
    for (let i = 0; i < seconds; i++) {
      this.running += 1000;
      this.clock += 1000;
      if (this.film) {
        const position = this.film.position + (this.film.playing ? 1 : 0);
        this.film = { ...this.film, position, word: ++this.word };
      }
      this.look();
      await tick();
    }
  }
  look() {
    this.pier.tick({
      child: this.child,
      watching: this.player ? "kid" : null,
      left: () => Math.max(0, this.limit - this.used),
      count: (id, seconds) => {
        assert.equal(id, "kid");
        this.used += seconds;
      },
    });
  }
}
const film = (position: number, duration = 3600): CastSeen => ({
  media: { url: "https://films.example/a.mp4", key: "tt1", title: "A", position, live: false },
  device: null,
  position,
  duration,
  playing: true,
  word: 0,
});
const near = (is: number, want: number) => assert.ok(Math.abs(is - want) <= 8, `${is}, not ${want}`);

beforeEach(() => localStorage.clear());

test("the time counts while the film runs over there, and at the limit it is stopped", async () => {
  const house = new House();
  house.limit = 60;
  house.cast();
  await house.pass(31);
  near(house.used, 30);
  assert.equal(house.stops, 0);
  await house.pass(40);
  assert.deepEqual([house.used, house.stops, house.film], [60, 1, null]);
  await house.pass(20);
  assert.equal(house.asked, 0, "it was told to stop and did");
});

test("a paused film, the player open here and a grown-up's film don't count", async () => {
  const house = new House();
  house.player = true;
  house.cast();
  await house.pass(30);
  assert.equal(house.used, 0, "the player counts that itself");
  house.player = false;
  house.film = { ...house.film!, playing: false };
  await house.pass(30);
  assert.equal(house.used, 0);
  house.child = null;
  house.cast();
  await house.pass(5);
  house.child = "kid";
  await house.pass(30);
  assert.equal(house.used, 0);
});

test("it goes on for the child who sent it, whoever's profile is on", async () => {
  const house = new House();
  house.cast();
  await house.pass(1);
  house.child = null;
  await house.pass(30);
  near(house.used, 30);
});

test("without an answer the time counts to the end of the film, then no more", async () => {
  const house = new House();
  house.cast({}, 100);
  await house.pass(11);
  house.film = null;
  house.lost = true;
  await house.pass(200);
  near(house.used, 100);
  assert.ok(house.asked >= 4, `asked ${house.asked}`);
  const { asked } = house;
  await house.pass(60);
  assert.equal(house.asked, asked);
});

test("found again after the time was up, it is stopped", async () => {
  const house = new House();
  house.limit = 40;
  house.cast();
  await house.pass(11);
  house.film = null;
  house.lost = true;
  await house.pass(60);
  assert.deepEqual([house.used, house.stops], [40, 0]);
  house.answer = () => true;
  await house.pass(20);
  assert.deepEqual([house.used, house.stops], [40, 1]);
});

test("it answers that the film is over: the time ends there", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  house.film = null;
  house.lost = true;
  house.answer = () => false;
  await house.pass(100);
  near(house.used, 26);
});

test("Pier was closed: what the TV says counts", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  house.answer = () => true;
  house.at = 310;
  await house.closedFor(1200);
  near(house.used, 310);
  await house.pass(20);
  near(house.used, 330);
});

test("Pier was closed and the TV says nothing: the time counts, at most the rest of the film", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  await house.closedFor(600);
  near(house.used, 611);
  await house.closedFor(20_000);
  near(house.used, 3600);
  await house.closedFor(20_000);
  near(house.used, 3600);
});

test("Pier was closed and the TV plays something else: the time counts once", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  house.answer = () => false;
  await house.closedFor(600);
  near(house.used, 611);
  await house.closedFor(600);
  near(house.used, 611);
});

test("a channel counts two hours at most without an answer", async () => {
  const house = new House();
  house.clock = NOON - 6 * 3600_000;
  house.cast({ live: true }, 0);
  await house.pass(11);
  await house.closedFor(5 * 3600);
  near(house.used, 7210);
});

test("nothing counts from before midnight", async () => {
  const house = new House();
  house.clock = new Date(2026, 11, 22, 23, 50).getTime();
  house.cast();
  await house.pass(1);
  house.used = 0;
  await house.closedFor(15 * 60);
  near(house.used, 5 * 60);
});

test("a film of last evening takes nothing from this morning", async () => {
  for (const [hour, minute, today] of [
    [19, 0, 0],
    [23, 30, 30 * 60],
  ]) {
    const house = new House();
    house.clock = new Date(2026, 11, 21, hour, minute).getTime();
    house.cast();
    await house.pass(1);
    house.used = 0;
    await house.closedFor(10 * 3600);
    near(house.used, today);
    localStorage.clear();
  }
});

test("never more than was left, and closed at the limit it is stopped at the next opening", async () => {
  const house = new House();
  house.limit = 100;
  house.cast();
  await house.pass(11);
  house.answer = () => true;
  house.at = 700;
  await house.closedFor(700);
  assert.deepEqual([house.used, house.stops], [100, 1]);
});

test("setting the clock back doesn't make the closed time free", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  await house.closedFor(-3000);
  near(house.used, 3600);
});

test("a television that slept counts by what the other one says", async () => {
  const house = new House();
  house.cast();
  await house.pass(11);
  house.clock += 900_000;
  house.look();
  near(house.used, 11);
  house.film = { ...house.film!, position: 911 };
  await house.pass(10);
  near(house.used, 920);
});

test("on a computer the film ends with Pier, so nothing counts for the time it was closed", async () => {
  const house = new House();
  house.endsWithPier = true;
  house.cast();
  await house.pass(11);
  house.answer = () => false;
  await house.closedFor(600);
  near(house.used, 11);
});

test("damaged notes are left alone", async () => {
  for (const note of ["null", "{", "7", '{"profile":"kid"}', '{"profile":"kid","media":{},"position":"x"}']) {
    localStorage.setItem("harbor.cast.time.v1", note);
    const house = new House();
    await house.pass(3);
    assert.equal(house.used, 0);
  }
});
