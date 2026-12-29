import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SoundCheck, talkingSpans, type SoundCheckPorts } from "../src/lib/subling/sound-check";
import {
  FRAME_SPEEDS,
  SoundTimeline,
  fitByTalking,
  fitWindow,
  pieces,
  shownAt,
  talkingOf,
  type Timed,
  type Timing,
} from "../src/lib/subling/sound-match";

const talk = JSON.parse(
  readFileSync(new URL("./fixtures/subling-sound-words.json", import.meta.url), "utf8"),
) as { lines: Timed[]; words: Timed[] };

/** Subtitle lines start about this much before the voice (the fixture's editor did so). */
const LEAD = 0.2;

const shown = (speed: number, delay: number) =>
  talk.lines.map((l) => ({ ...l, start: speed * l.start + delay, end: speed * l.end + delay }));

/** What a recognizer does to clean speech: misses some words, mishears others, hears music. */
function rough(words: Timed[]): Timed[] {
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Timed[] = [];
  for (const w of words) {
    const r = rnd();
    if (r < 0.35) continue;
    out.push(r < 0.5 ? { ...w, text: "mmhm" } : { ...w, start: w.start + (rnd() - 0.5) * 0.3 });
  }
  for (let i = 0; i < 40; i++) {
    const at = rnd() * 240;
    out.push({ text: ["the", "yeah", "harbor", "again"][i % 4], start: at, end: at + 0.3 });
  }
  return out.sort((a, b) => a.start - b.start);
}

test("pieces keep real words and pair up Chinese characters", () => {
  assert.deepEqual(pieces("<i>Don't</i> go [door slams] to the HARBOR!"), [
    "dont",
    "the",
    "harbor",
  ]);
  assert.deepEqual(pieces("我们走吧"), ["我们", "们走", "走吧"]);
});

test("lines shown 2.4 s late are moved 2.4 s earlier", () => {
  const fit = fitWindow(shown(1, 2.4), talk.words, 0, 240);
  assert.ok(fit);
  assert.equal(fit.method, "words");
  assert.equal(fit.speed, 1);
  assert.ok(Math.abs(fit.shift - LEAD + 2.4) < 0.2, `shift ${fit.shift}`);
});

test("an early subtitle is found through a rough recognizer", () => {
  const fit = fitWindow(shown(1, -6.1), rough(talk.words), 0, 240);
  assert.ok(fit);
  assert.ok(Math.abs(fit.shift - LEAD - 6.1) < 0.3, `shift ${fit.shift}`);
});

test("a subtitle timed for 25 fps on a 23.976 film is found as a drift", () => {
  const speed = 25 / 23.976;
  const fit = fitWindow(shown(speed, -3), talk.words, 0, 260);
  assert.ok(fit);
  assert.ok(Math.abs(fit.speed * speed - 1) < 1e-3, `speed ${fit.speed}`);
  // Each point says when its line was heard.
  for (const p of fit.points) {
    const written = (p.from + 3) / speed;
    const line = talk.lines.find((l) => Math.abs(l.start - written) < 1e-6);
    assert.ok(line);
    assert.ok(Math.abs(p.to - (line.start + 0.2)) < 0.6, `${p.to} vs ${line.start}`);
  }
});

test("another language falls back to when people talk", () => {
  const foreign = shown(1, 3.5).map((l, i) => ({ ...l, text: `ligne numéro ${i}` }));
  const fit = fitWindow(foreign, talk.words, 0, 240);
  assert.ok(fit);
  assert.equal(fit.method, "talking");
  assert.ok(Math.abs(fit.shift + 3.5) < 0.5, `shift ${fit.shift}`);
});

test("talking alone from a voice detector", () => {
  const spans = talkingOf(talk.words);
  const fit = fitByTalking(shown(1, -1.8), spans, 0, 240);
  assert.ok(fit);
  assert.ok(Math.abs(fit.shift - 1.8) < 0.5, `shift ${fit.shift}`);
});

test("nothing is said when the sound has nothing to do with the lines", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const noise = Array.from({ length: 200 }, () => {
    const at = rnd() * 240;
    return {
      text: talk.words[Math.floor(rnd() * talk.words.length)].text,
      start: at,
      end: at + 0.3,
    };
  });
  assert.equal(fitWindow(shown(1, 0), noise, 0, 240), null);
  assert.equal(fitWindow(shown(1, 0).slice(0, 3), talk.words, 0, 240), null);
});

test("the timeline sets the delay, then keeps it", () => {
  const line = new SoundTimeline();
  const fit = fitWindow(shown(1, 2.4), talk.words, 0, 240)!;
  // The player already has 2.4 s of delay from the user: shown = written + 2.4.
  line.reset({ speed: 1, delay: 2.4 });
  line.add(fit);
  const next = line.solve(120);
  assert.ok(next);
  assert.equal(next.speed, 1);
  assert.ok(Math.abs(next.delay - LEAD) < 0.2, `delay ${next.delay}`);
  // Applied; the next check finds it right and changes nothing.
  line.applied = next;
  line.add(fitWindow(shown(1, next.delay), talk.words, 0, 240)!);
  assert.equal(line.solve(150), null);
});

test("the timeline turns a frame-rate drift into speed and delay", () => {
  const speed = 25 / 23.976;
  const line = new SoundTimeline();
  line.add(fitWindow(shown(speed, -3), talk.words, 0, 260)!);
  const next = line.solve(120)!;
  assert.ok(next);
  // The file's times run 25/23.976 too long: the speed undoes that.
  assert.ok(Math.abs(next.speed * speed - 1) < 1e-3, `speed ${next.speed}`);
  for (const l of talk.lines) {
    const inFile = speed * l.start - 3;
    assert.ok(
      Math.abs(shownAt(inFile, next) - l.start) < 0.5,
      `${shownAt(inFile, next)} vs ${l.start}`,
    );
  }
});

test("slow drift with no frame-rate cause shows over many checks", () => {
  const drift = 1.0015; // 5.4 s an hour
  const line = new SoundTimeline();
  for (let minute = 0; minute <= 40; minute += 10) {
    const base = minute * 60;
    const lines = talk.lines.map((l) => ({
      ...l,
      start: (l.start + base) * drift,
      end: (l.end + base) * drift,
    }));
    const words = talk.words.map((w) => ({ ...w, start: w.start + base, end: w.end + base }));
    const fit = fitWindow(lines, words, base, base + 240);
    assert.ok(fit, `window at ${minute}`);
    line.add(fit);
  }
  const next = line.solve(40 * 60)!;
  assert.ok(next);
  assert.ok(Math.abs(next.speed * drift - 1) < 3e-4, `speed ${next.speed}`);
  assert.ok(FRAME_SPEEDS.every((s) => Math.abs(s - next.speed) > 1e-6));
});

// ------------------------------------------------------------------ the check while playing

/** A player whose subtitle is written 2.4 s late, playing the fixture's talk on repeat. */
function player(start: Timing = { speed: 1, delay: 0 }) {
  const state = { at: 0, timing: { ...start }, sets: [] as Timing[], heard: [] as number[] };
  const cycle = 260;
  const ports: SoundCheckPorts = {
    position: () => state.at,
    ready: () => true,
    timing: () => state.timing,
    setTiming: (t) => {
      state.timing = t;
      state.sets.push(t);
    },
    lines: async (from, to) => {
      const out: Timed[] = [];
      for (let base = Math.floor(from / cycle) * cycle; base < to; base += cycle)
        for (const l of talk.lines)
          out.push({ ...l, start: l.start + base + 2.4, end: l.end + base + 2.4 });
      return out;
    },
    hear: async (from, to) => {
      state.heard.push(from);
      const words: Timed[] = [];
      for (let base = Math.floor(from / cycle) * cycle; base < to; base += cycle)
        for (const w of talk.words) {
          const start = w.start + base;
          if (start >= from && start <= to) words.push({ ...w, start, end: w.end + base });
        }
      return { words };
    },
  };
  return { state, ports };
}

const settle = () => new Promise((done) => setImmediate(done));

test("while playing: first check after a moment, lines moved, checked again later", async () => {
  const { state, ports } = player();
  const check = new SoundCheck(ports, { firstAfter: 10, every: 300, window: 120 });
  check.tick();
  assert.equal(state.heard.length, 0);
  state.at = 11;
  check.tick();
  await settle();
  await settle();
  assert.equal(state.heard.length, 1);
  assert.equal(state.sets.length, 1);
  assert.ok(Math.abs(state.sets[0].delay - (LEAD - 2.4)) < 0.25, `delay ${state.sets[0].delay}`);
  // Not before the next check is due; then it finds nothing to change.
  state.at = 200;
  check.tick();
  await settle();
  assert.equal(state.heard.length, 1);
  state.at = 320;
  check.tick();
  await settle();
  await settle();
  assert.equal(state.heard.length, 2);
  assert.equal(state.sets.length, 1);
});

test("while playing: a delay changed by hand stops the checks for this video", async () => {
  const { state, ports } = player();
  const check = new SoundCheck(ports, { firstAfter: 0, every: 60, window: 120 });
  state.at = 5;
  check.tick();
  await settle();
  await settle();
  assert.equal(state.sets.length, 1);
  state.timing = { speed: 1, delay: 1 };
  state.at = 400;
  check.tick();
  await settle();
  assert.equal(state.heard.length, 1);
});

test("while playing: no way to hear stops quietly", async () => {
  const { state, ports } = player();
  const events: string[] = [];
  const check = new SoundCheck(
    { ...ports, hear: async () => null, tell: (e) => events.push(e.type) },
    { firstAfter: 0 },
  );
  state.at = 1;
  check.tick();
  await settle();
  state.at = 1000;
  check.tick();
  await settle();
  assert.deepEqual(events, ["unable"]);
  assert.equal(state.sets.length, 0);
});

test("talking is found in plain sound", () => {
  const rate = 16000;
  const samples = new Float32Array(rate * 10);
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const voice = (t > 2 && t < 4) || (t > 6 && t < 8.5);
    samples[i] =
      rnd() * 0.004 +
      (voice
        ? 0.3 * Math.sin(2 * Math.PI * 440 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t))
        : 0);
  }
  const spans = talkingSpans(samples, rate, 100);
  assert.equal(spans.length, 2, JSON.stringify(spans));
  assert.ok(Math.abs(spans[0].start - 102) < 0.15 && Math.abs(spans[0].end - 104) < 0.15);
  assert.ok(Math.abs(spans[1].start - 106) < 0.15 && Math.abs(spans[1].end - 108.5) < 0.15);
});

test("while playing: a move the player reports late is not taken for one made by hand", async () => {
  const { state, ports } = player();
  let sent: Timing | null = null;
  const check = new SoundCheck(
    { ...ports, setTiming: (t) => void (sent = t) },
    { firstAfter: 0, every: 60, window: 120 },
  );
  state.at = 5;
  check.tick();
  await settle();
  await settle();
  assert.ok(sent);
  // The next look comes before mpv has told the new delay.
  state.at = 5.5;
  check.tick();
  state.timing = sent;
  state.at = 400;
  check.tick();
  await settle();
  await settle();
  assert.equal(state.heard.length, 2);
});
