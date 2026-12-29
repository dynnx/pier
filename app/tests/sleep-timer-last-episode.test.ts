import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isNaturalEnd } from "../src/lib/player/playback-end.ts";
import { queueSessionIndex } from "../src/lib/queue-session.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

// "End of episode" paused and switched itself off, and autoplay opened the next one regardless.
// "After n episodes" was used up completely at the first end.
const HOUR = 3600;

/** The player's parts that act when an episode ends, in the order the player runs them. */
function player(mode: any) {
  let position = 0;
  let episode = 1;
  let status = "loading";
  let source = 0;
  const paused: string[] = [];
  const opened: number[] = [];
  const store = {
    getSleepMode: () => mode,
    useSleepMode: () => mode,
    useSleepRemainingMs: () => null,
    setSleepMode: (next: any) => (mode = next),
    clearSleepMode: () => (mode = { kind: "off" }),
    registerSleepFireHandler() {},
  };
  const clock = { getPlaybackPosition: () => position };
  const timer = hookHarness("src/views/player/hooks/use-sleep-timer.ts", "useSleepTimer", {
    "@/lib/player/playback-clock": clock,
    "@/lib/sleep-timer-store": store,
    "@/lib/subling/live-hold": { pauseForGood: () => false },
  });
  const auto = hookHarness(
    "src/views/player/hooks/use-auto-next-episode.ts",
    "useAutoNextEpisode",
    { "@/lib/player/playback-clock": clock, "@/lib/player/playback-end": { isNaturalEnd } },
  );
  const bridgeRef = { current: { pause: (why: string) => paused.push(why) } };
  const startedNearEndRef = { current: false };
  const goToEpisode = (next: any) => opened.push(next.episode);
  const once = () => {
    const url = `fixture://${episode}/${source}`;
    const at = {
      bridgeRef,
      status,
      durationSec: HOUR,
      srcUrl: url,
      episodeKey: `tt1|1|${episode}`,
    };
    const sleep = timer.render(at);
    auto.render({
      src: { url },
      snap: { status, durationSec: HOUR, errorCode: null },
      nextEp: sleep.stopsHere ? null : { episode: episode + 1 },
      canChangeEpisode: true,
      cancelled: false,
      startedNearEndRef,
      goToEpisode,
    });
  };
  // A change of the timer draws the player again.
  const draw = () => {
    for (let i = 0; i < 4; i += 1) once();
  };
  const to = (next: string, at: number) => {
    status = next;
    position = at;
    draw();
  };
  return {
    paused,
    opened,
    mode: () => mode,
    play() {
      to("loading", 0);
      to("playing", 5);
    },
    end: () => to("ended", HOUR),
    /** The next one is there, while the player still says "ended". */
    follow() {
      episode += 1;
      draw();
      this.play();
    },
    otherSource() {
      source += 1;
      this.play();
    },
  };
}

test("End of episode stops there, with autoplay on", () => {
  const p = player({ kind: "end_episode" });
  p.play();
  p.end();
  assert.deepEqual(p.opened, []);
  assert.equal(p.paused.length, 1);
  assert.equal(p.mode().kind, "off");
});

test("without a timer the next episode still opens", () => {
  const p = player({ kind: "off" });
  p.play();
  p.end();
  assert.deepEqual(p.opened, [2]);
});

test("after it stopped, playing on by hand works as always", () => {
  const p = player({ kind: "end_episode" });
  p.play();
  p.end();
  p.follow();
  p.end();
  assert.deepEqual(p.opened, [3]);
});

test("End of next episode counts one at each end and stops at the second", () => {
  const p = player({ kind: "end_next_episode", remaining: 2 });
  p.play();
  p.end();
  assert.deepEqual(p.opened, [2]);
  assert.deepEqual(p.mode(), { kind: "end_next_episode", remaining: 1 });
  assert.equal(p.paused.length, 0);
  p.follow();
  assert.deepEqual(p.mode(), { kind: "end_next_episode", remaining: 1 });
  p.end();
  assert.deepEqual(p.opened, [2]);
  assert.equal(p.paused.length, 1);
  assert.equal(p.mode().kind, "off");
});

test("an episode left at its credits counts too", () => {
  const p = player({ kind: "end_next_episode", remaining: 2 });
  p.play();
  p.follow();
  assert.deepEqual(p.mode(), { kind: "end_next_episode", remaining: 1 });
  p.end();
  assert.deepEqual(p.opened, []);
});

test("another source of the same episode keeps the timer", () => {
  const p = player({ kind: "end_episode" });
  p.play();
  p.otherSource();
  assert.equal(p.mode().kind, "end_episode");
  p.end();
  assert.deepEqual(p.opened, []);
});

test("the queue does not open its next title either, and keeps it", () => {
  const items = ["a", "b"].map((id) => ({ id, meta: { id, type: "movie", name: id }, addedAt: 1 }));
  for (const stopsHere of [true, false]) {
    const done: string[] = [];
    const h = hookHarness("src/views/player/hooks/use-queue-advance.ts", "useQueueAdvance", {
      "@/lib/queue-session": { queueSessionIndex },
      "@/lib/player/playback-clock": { getPlaybackPosition: () => HOUR },
      "@/lib/player/playback-end": { isNaturalEnd },
      "@/lib/download/completed-episode-source": {},
      "@/lib/queue": {
        getSleepAtEnd: () => false,
        setSleepAtEnd() {},
        queueArchive: (id: string) => !!done.push(`seen ${id}`),
      },
    });
    h.render({
      src: { url: "fixture://a", meta: items[0].meta, queueItemId: "a" },
      queue: items,
      snap: { status: "ended", durationSec: HOUR },
      isLive: false,
      roomGuest: false,
      queueDrivesNav: true,
      instantPlay: true,
      stopsHere,
      startedNearEndRef: { current: false },
      openPicker: (meta: any) => done.push(`open ${meta.id}`),
      closePlayer: () => done.push("close"),
    });
    assert.deepEqual(done, stopsHere ? ["seen a"] : ["seen a", "open b"]);
  }
});

test("the player asks the timer before it goes on or gets the next one ready", () => {
  const page = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  assert.match(page, /!sleep\.stopsHere \? airedNext : null/);
  assert.match(page, /!sleepAtEndArmed &&\s*!sleep\.stopsHere &&/);
  assert.match(page, /stopsHere: sleep\.stopsHere/);
});
