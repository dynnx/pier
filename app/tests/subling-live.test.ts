import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { createContext, runInContext } from "node:vm";
import {
  LiveHold,
  memoryOf,
  pauseForGood,
  type DelayChoice,
  type HoldMemory,
} from "../src/lib/subling/live-hold";
import {
  LiveSubs,
  channelLanguage,
  forgetQuestion,
  withOff,
  type LiveInput,
} from "../src/lib/subling/live-subs";
import { MadeSession, type Ears, type EarsEvent, type MadeTexts } from "../src/lib/subling/made";

const texts = new Proxy({}, { get: (_, name) => () => String(name) }) as MadeTexts;
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

test.beforeEach(() =>
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_000_000 }),
);
test.afterEach(() => mock.timers.reset());

/** A channel: it goes on while the picture stands, as far as the player keeps it. */
async function channel(
  options: {
    choice?: DelayChoice;
    expected?: number;
    room?: number;
    memory?: HoldMemory;
    late?: number;
    hold?: boolean;
    canPause?: boolean;
    apart?: number;
  } = {},
) {
  const picture = {
    live: true,
    position: 100,
    duration: 0,
    buffered: 1.5,
    paused: false,
    waiting: false,
    broken: false,
  };
  const calls: string[] = [];
  const learned: number[] = [];
  const set = { choice: options.choice ?? "auto", late: options.late ?? 3, talking: false };
  const memory = options.memory ?? { stops: 0, held: 0, over: false, seen: 0 };
  const hold = new LiveHold(
    {
      pause: () => {
        calls.push("pause");
        if (options.canPause !== false) picture.paused = true;
      },
      play: () => {
        calls.push("play");
        picture.paused = false;
      },
      choice: () => set.choice,
      expected: () => options.expected ?? 4,
      learned: (seconds) => learned.push(seconds),
    },
    memory,
  );
  let hear: (event: EarsEvent) => void = () => {};
  let jobs = 0;
  const ears: Ears = {
    check: async () => ({ ok: true, installed: true, engine: "whisper" }),
    start: async (_start, tell) => {
      jobs++;
      hear = tell;
    },
    allow: () => {},
    stop: () => {},
  };
  const told: Record<string, unknown>[] = [];
  const session = new MadeSession(
    ears,
    {
      picture: () => picture,
      media: () => ({ url: "http://tv.example/1.ts" }),
      audio: () => ({ index: 1 }),
      startTime: async () => 0,
      connections: async () => null,
      mayDownload: async () => true,
    },
    texts,
    (message) => told.push(message as Record<string, unknown>),
    options.hold === false ? null : hold,
  );
  await session.start("en", false);
  await settle();
  const live = () => picture.position + picture.buffered - (options.apart ?? 0);
  const open = () => {
    hear({ type: "opened", at: live() - 1 });
    hear({ type: "read", seconds: 1, until: live() });
  };
  let spokenAt = live();
  let waiting: { at: number; start: number }[] = [];
  const pass = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 10); i++) {
      if (!picture.waiting && !picture.broken) {
        if (!picture.paused) picture.position += 0.1;
        else picture.buffered = Math.min(options.room ?? 30, picture.buffered + 0.1);
      }
      // A word every two seconds, known `late` seconds after the sound of it was there.
      if (set.talking && Date.now() - spokenAt >= 2000) {
        spokenAt = Date.now();
        waiting.push({ at: Date.now() + set.late * 1000, start: live() });
      }
      for (const word of waiting.filter((w) => w.at <= Date.now()))
        hear({
          type: "words",
          final: true,
          from: word.start,
          to: word.start + 0.4,
          words: [["Hello", word.start, word.start + 0.4]],
        });
      waiting = waiting.filter((w) => w.at > Date.now());
      hear({ type: "read", seconds: 1, until: live() });
      mock.timers.tick(100);
    }
  };
  const talk = () => {
    spokenAt = Date.now();
    set.talking = true;
  };
  const of = (type: string) => told.filter((message) => message.type === type);
  return {
    picture, calls, learned, set, memory, hold, session, told, of, pass, talk, open, live,
    hear: (event: EarsEvent) => hear(event),
    jobs: () => jobs,
  };
}
const near = (a: number, b: number, by = 0.6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test("live TV stands still once, as long as asked, and a word is there before it is said", async () => {
  const c = await channel({ choice: "5" });
  c.pass(2);
  assert.deepEqual(c.calls, [], "not before the sound is read");
  c.open();
  c.pass(1);
  assert.deepEqual(c.calls, ["pause"]);
  c.pass(6);
  assert.deepEqual(c.calls, ["pause", "play"]);
  assert.deepEqual(c.of("held"), [{ type: "held", on: true }]);
  near(c.picture.buffered, 6.5);
  c.talk();
  c.pass(30);
  const lines = c.of("text").filter((m) => m.final);
  assert.ok(lines.length > 5);
  assert.deepEqual(c.calls, ["pause", "play"], "no more stops");
});

test("words go out before the picture is there only when it is held back", async () => {
  for (const [hold, count] of [
    [true, 1],
    [false, 0],
  ] as const) {
    const c = await channel({ choice: "5", hold });
    c.open();
    c.pass(8);
    const at = c.picture.position + 1.2;
    c.hear({ type: "words", final: true, from: at, to: at + 0.4, words: [["Hi", at, at + 0.4]] });
    c.pass(0.3);
    assert.equal(c.of("text").length, count);
    c.session.stop();
  }
});

test("too short a guess is put right once, and the next channel begins with what was needed", async () => {
  const c = await channel({ expected: 3, late: 8 });
  c.open();
  c.pass(4);
  c.talk();
  c.pass(120);
  assert.deepEqual(c.calls, ["pause", "play", "pause", "play"]);
  near(c.memory.held, 8 - 1.5 + 0.7, 0.8);
  near(c.learned.at(-1)!, 8 - 1.5 + 0.7, 0.8);
});

test("never more than 15 seconds nor three stops", async () => {
  const c = await channel({ expected: 3, late: 40 });
  c.open();
  c.talk();
  c.pass(400);
  assert.ok(c.memory.held <= 15.01);
  assert.ok(c.memory.stops <= 3);
  assert.equal(c.picture.paused, false);
});

test("a stream that keeps nothing goes on without a delay", async () => {
  const c = await channel({ choice: "10", room: 2 });
  c.open();
  c.pass(60);
  assert.deepEqual(c.calls, ["pause", "play"]);
  assert.equal(c.of("held").length, 0);
  assert.equal(c.picture.paused, false);
});

test("a player that can't stand still is left alone", async () => {
  const c = await channel({ canPause: false });
  c.open();
  c.pass(60);
  assert.deepEqual(c.calls, ["pause", "play"]);
  assert.equal(c.of("held").length, 0);
});

test("pause and play by hand: no stop while paused, and play during the stop ends it for good", async () => {
  const c = await channel({ choice: "5" });
  c.picture.paused = true;
  c.open();
  c.pass(5);
  assert.deepEqual(c.calls, []);
  c.picture.paused = false;
  c.pass(1);
  assert.deepEqual(c.calls, ["pause"]);
  c.picture.paused = false;
  c.pass(60);
  assert.equal(c.picture.paused, false);
  assert.equal(c.calls.filter((call) => call === "pause").length, 1);
});

test("a pause by hand later changes nothing", async () => {
  const c = await channel({ choice: "5" });
  c.open();
  c.pass(8);
  c.picture.paused = true;
  c.pass(4);
  const calls = c.calls.length;
  c.picture.paused = false;
  c.pass(40);
  assert.equal(c.calls.length, calls);
  assert.equal(c.of("held").length, 1);
});

test("changing the choice while paused by hand doesn't start the picture", async () => {
  const c = await channel({ choice: "3" });
  c.open();
  c.pass(6);
  c.picture.paused = true;
  c.pass(1);
  c.set.choice = "15";
  c.pass(20);
  assert.equal(c.picture.paused, true);
});

test("back to live: no more delay on this channel, and its lines as they always came", async () => {
  const c = await channel({ choice: "5" });
  c.open();
  c.pass(8);
  c.hold.backToLive();
  c.picture.position += c.picture.buffered - 1.5;
  c.picture.buffered = 1.5;
  c.pass(90);
  assert.deepEqual(c.calls, ["pause", "play"]);
  assert.deepEqual(c.of("held").at(-1), { type: "held", on: false });
});

test("back to live during the stop plays at once", async () => {
  const c = await channel({ choice: "10" });
  c.open();
  c.pass(3);
  c.hold.backToLive();
  assert.equal(c.picture.paused, false);
  c.pass(60);
  assert.deepEqual(c.calls, ["pause", "play"]);
});

test("lost internet: the delay is gone with what was loaded, and comes back once", async () => {
  const c = await channel({ choice: "5" });
  c.open();
  c.pass(20);
  c.picture.waiting = true;
  c.picture.buffered = 0;
  c.pass(3);
  assert.equal(c.calls.length, 2, "not while it waits");
  c.picture.waiting = false;
  c.picture.buffered = 1.5;
  c.pass(6);
  assert.deepEqual(c.of("held").map((m) => m.on), [true, false]);
  c.pass(40);
  assert.deepEqual(c.calls, ["pause", "play", "pause", "play"]);
  assert.deepEqual(c.of("held").map((m) => m.on), [true, false, true]);
});

test("a stream that breaks during the stop isn't left paused", async () => {
  const c = await channel({ choice: "10" });
  c.open();
  c.pass(3);
  c.picture.broken = true;
  c.pass(0.2);
  assert.equal(c.calls.at(-1), "play");
});

test("a stream opened again during the stop plays", async () => {
  const c = await channel({ choice: "10" });
  c.open();
  c.pass(3);
  c.picture.paused = false; // "loading": the player itself is still paused
  c.pass(0.2);
  assert.equal(c.calls.at(-1), "play");
});

test("sleep during the stop: it plays when the computer wakes", async () => {
  const c = await channel({ choice: "10" });
  c.open();
  c.pass(3);
  mock.timers.setTime(Date.now() + 3_600_000);
  c.pass(0.3);
  assert.equal(c.picture.paused, false);
  assert.equal(c.of("held").length, 0);
  c.pass(45);
  assert.equal(c.of("held").length, 1, "and is held back after that");
});

test("closed, or another channel, during the stop: never left standing", async () => {
  const c = await channel({ choice: "10" });
  c.open();
  c.pass(3);
  assert.equal(c.picture.paused, true);
  c.session.stop();
  assert.equal(c.picture.paused, false);
  c.pass(30);
  assert.deepEqual(c.calls, ["pause", "play"]);
});

test("a small window and back: still behind, so no second stop", async () => {
  const memory = memoryOf("channel-1");
  const c = await channel({ choice: "5", memory });
  c.open();
  c.pass(8);
  c.session.stop();
  const again = await channel({ choice: "5", memory: memoryOf("channel-1") });
  again.picture.buffered = c.picture.buffered;
  again.open();
  again.pass(20);
  assert.deepEqual(again.calls, []);
  assert.deepEqual(again.of("held"), [{ type: "held", on: true }]);
  assert.equal(memoryOf("channel-2").held, 0, "each channel for itself");
});

test("delay off: nothing stands still", async () => {
  const c = await channel({ choice: "off" });
  c.open();
  c.talk();
  c.pass(60);
  assert.deepEqual(c.calls, []);
});

test("closed while the speech files are asked for or loaded: nothing is said or started", async () => {
  let answer: (yes: boolean) => void = () => {};
  let started = 0;
  const told: unknown[] = [];
  const session = new MadeSession(
    {
      check: async () => ({ ok: true, installed: false }),
      start: async () => void started++,
      allow() {},
      stop() {},
    },
    {
      picture: () => ({ live: true, position: 0, duration: 0, buffered: 0, paused: false, waiting: false, broken: false }),
      media: () => ({ url: "x" }),
      audio: () => ({ index: 1 }),
      startTime: async () => 0,
      connections: async () => 1,
      mayDownload: () => new Promise((resolve) => (answer = resolve)),
    },
    texts,
    (message) => told.push(message),
  );
  void session.start("en", false);
  await settle();
  session.stop();
  answer(true);
  await settle();
  assert.deepEqual([started, told], [0, []]);
});

test("a server that starts its clock anew for each connection: no stop, nothing learned", async () => {
  for (const apart of [6, 12, -6]) {
    const c = await channel({ apart });
    c.open();
    c.talk();
    c.pass(60);
    assert.deepEqual([c.calls, c.learned, c.of("held")], [[], [], []], `${apart} s apart`);
    c.session.stop();
  }
});

test("the window put away or the sleep timer during the stop: it stays paused", async () => {
  const c = await channel({ choice: "5" });
  assert.equal(pauseForGood(), false);
  c.open();
  c.pass(3);
  assert.equal(pauseForGood(), true);
  c.pass(20);
  assert.deepEqual([c.picture.paused, c.calls], [true, ["pause"]]);
  c.picture.paused = false;
  c.pass(20);
  assert.deepEqual(c.calls, ["pause"], "far enough behind by now");
  assert.deepEqual(c.of("held"), [{ type: "held", on: true }]);
  c.session.stop();
});

// ------------------------------------------------------------------ when they begin

test("the language of a channel is its country's; without one it isn't guessed from its name", () => {
  assert.equal(channelLanguage("ES | Deportes", "Canal"), "es");
  assert.equal(channelLanguage("UK Sports", ""), "en");
  assert.equal(channelLanguage("", "FR: Info"), "fr");
  assert.equal(channelLanguage("Sports", "IT Crowd"), "");
});

function starter(more: Partial<LiveInput> = {}, ports: { ok?: boolean; one?: boolean; yes?: boolean | null; broke?: boolean } = {}) {
  forgetQuestion();
  const input: LiveInput = {
    made: "on",
    delay: "auto",
    off: [],
    child: false,
    together: false,
    replay: false,
    language: "",
    setMade: (made) => (input.made = made),
    setOff: (id, off) => (input.off = withOff(input.off, id, off)),
    ...more,
  };
  const player = {
    channel: "a",
    live: true,
    playing: true,
    tracks: [] as never[],
    language: "en",
    making: false,
  };
  const count = { asked: 0, started: 0, stopped: 0 };
  const live = new LiveSubs(
    () => input,
    () => player,
    {
      check: async () => ({ ok: ports.ok ?? true, installed: true }),
      connections: async () => (ports.one ? 1 : null),
      oneOnly: () => !!ports.broke,
      ask: async () => {
        count.asked++;
        return ports.yes === undefined ? true : ports.yes;
      },
      start: () => {
        count.started++;
        return (player.making = true);
      },
      stop: () => {
        count.stopped++;
        player.making = false;
      },
    },
  );
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds * 2; i++) {
      live.tick();
      await settle();
      mock.timers.tick(500);
    }
  };
  return { input, player, count, live, pass };
}
const own = (lang: string, selected = false) => ({ id: lang, lang, label: lang, selected }) as never;

test("on: they begin by themselves, once per channel", async () => {
  const s = starter();
  await s.pass(3);
  assert.equal(s.count.started, 0, "not while zapping");
  await s.pass(20);
  assert.equal(s.count.started, 1);
  s.player.making = false;
  await s.pass(60);
  assert.equal(s.count.started, 1, "ended: not again by itself");
  s.player.channel = "b";
  await s.pass(10);
  assert.equal(s.count.started, 2);
});

test("asked once before the first time, and the answer is kept", async () => {
  const yes = starter({ made: "ask" });
  await yes.pass(20);
  assert.deepEqual([yes.count.asked, yes.count.started, yes.input.made], [1, 1, "on"]);
  const no = starter({ made: "ask" }, { yes: false });
  await no.pass(20);
  no.player.channel = "b";
  await no.pass(20);
  assert.deepEqual([no.count.asked, no.count.started, no.input.made], [1, 0, "off"]);
});

test("left without an answer: still to be asked, but not again before the next start", async () => {
  const s = starter({ made: "ask" }, { yes: null });
  await s.pass(20);
  s.player.channel = "b";
  await s.pass(40);
  assert.deepEqual([s.count.asked, s.count.started, s.input.made], [1, 0, "ask"]);
  const next = starter({ made: "ask" });
  await next.pass(20);
  assert.deepEqual([next.count.asked, next.input.made], [1, "on"]);
});

test("not asked: a child, a computer that can't, an account with one connection", async () => {
  for (const s of [
    starter({ made: "ask", child: true }),
    starter({ made: "ask" }, { ok: false }),
    starter({ made: "ask" }, { one: true }),
  ]) {
    await s.pass(20);
    assert.deepEqual([s.count.asked, s.count.started, s.input.made], [0, 0, "ask"]);
  }
});

test("a provider where the picture broke off once isn't tried by itself again", async () => {
  for (const made of ["on", "ask"] as const) {
    const s = starter({ made }, { broke: true });
    await s.pass(20);
    assert.deepEqual([s.count.asked, s.count.started], [0, 0]);
  }
});

test("the channel's own subtitles come first, also when they turn up late", async () => {
  const s = starter();
  s.player.tracks = [own("eng")];
  await s.pass(20);
  assert.equal(s.count.started, 0);
  s.player.tracks = [own("fre")];
  await s.pass(20);
  assert.equal(s.count.started, 1, "in another language, and not shown");
  s.player.tracks = [own("fre", true)];
  await s.pass(20);
  assert.deepEqual([s.count.stopped, s.count.started], [1, 1]);
});

test("turned off for a channel, for a replay and for films: not there", async () => {
  const off = starter({ off: ["a"] });
  const replay = starter({ replay: true });
  const film = starter();
  film.player.live = false;
  for (const s of [off, replay, film]) {
    await s.pass(30);
    assert.equal(s.count.started, 0);
  }
  off.player.channel = "b";
  await off.pass(10);
  assert.equal(off.count.started, 1);
});

test("lost internet ends them: tried again after a while, three times", async () => {
  const s = starter();
  await s.pass(10);
  for (let i = 0; i < 5; i++) {
    s.player.making = false;
    s.live.again();
    await s.pass(30);
  }
  assert.equal(s.count.started, 3);
});

test("off for a channel and on again; the list stays short", () => {
  assert.deepEqual(withOff(withOff([], "a", true), "a", true), ["a"]);
  assert.deepEqual(withOff(["a", "b"], "a", false), ["b"]);
  assert.equal(withOff(Array.from({ length: 300 }, (_, i) => `${i}`), "x", true).length, 300);
});

// ------------------------------------------------------------------ in Subling's own page

test("held back, a line shows when it is said, also while it is being written", () => {
  const read = (path: string) => readFileSync(new URL(`../public/subling/${path}`, import.meta.url), "utf8");
  const SL: Record<string, any> = {
    Tracks: { list: () => [], get: () => null, remove() {} },
    Stream: { key: () => "", hints: () => [] },
    Fixes: { apply: (text: string) => text, cue: () => null },
    S: {},
  };
  const window: Record<string, any> = { SL, setTimeout, clearTimeout, console };
  window.window = window.globalThis = window;
  createContext(window);
  runInContext(read("content/made.js"), window);
  const { Made } = SL;
  // Only this part of the overlay, as it stands there.
  const overlay = read("host/overlay.js");
  const from = overlay.indexOf("const { open, stop: stopMade } = Made;");
  const to = overlay.indexOf("Made.stop = function", from);
  runInContext(`(() => { const { Made } = SL; ${overlay.slice(from, to)} })()`, window);
  const run: Record<string, any> = { key: "k", lang: "en", gen: 1, heard: [], video: { currentTime: 100, addEventListener() {}, removeEventListener() {} }, clock: { video: (s: number) => s } };
  run.watched = run.video;
  Made.run = run;
  const track = { id: "made:k:en", cues: [] as unknown[] };
  Made.hold({ now: () => run.video.currentTime, open: true });
  Made.open(run, track, "Hello there", { sid: 1, start: 104 });
  assert.equal(Made.showing(track, 100).length, 0, "not said yet");
  run.video.currentTime = 104.2;
  assert.equal(Made.showing(track, 104.2).length, 1);
});

test("a replayed programme is marked as one", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const catchUp = read("views/live/hooks/use-live-actions.ts");
  assert.match(catchUp.slice(catchUp.indexOf("handlePlayCatchup")), /isLive: true,\s+isReplay: true/);
});
