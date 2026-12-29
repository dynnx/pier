import assert from "node:assert/strict";
import test from "node:test";
import { ReadingSoundPlayer } from "../src/lib/reading-sounds/player.ts";
import type { Layer, ReadingSound } from "../src/lib/reading-sounds/make.ts";

/** Stands in for the sound card and writes down what it was asked. Makes no sound. */
function card({ locked = false } = {}) {
  const contexts: FakeContext[] = [];
  class FakeContext {
    state = locked ? "suspended" : "running";
    currentTime = 0;
    destination = {};
    level = 0;
    running = new Set<object>();
    onstatechange: (() => void) | null = null;
    constructor() {
      contexts.push(this);
    }
    createGain() {
      const context = this;
      const gain = {
        value: 0,
        cancelScheduledValues() {},
        setValueAtTime(value: number) {
          gain.value = value;
        },
        setTargetAtTime(value: number) {
          gain.value = value;
          context.level = value;
        },
      };
      return { gain, connect: (to: unknown) => to, disconnect() {} };
    }
    createBuffer(_: number, length: number, rate: number) {
      return { length, duration: length / rate, copyToChannel() {} };
    }
    createBufferSource() {
      const context = this;
      const source = {
        buffer: null as unknown,
        loop: false,
        connect: (to: unknown) => to,
        disconnect() {},
        start: () => void context.running.add(source),
        stop: () => void context.running.delete(source),
      };
      return source;
    }
    async resume() {
      if (!locked) this.state = "running";
    }
    async suspend() {
      this.state = "suspended";
    }
    async close() {
      this.state = "closed";
    }
  }
  return {
    contexts,
    unlock: () => (locked = false),
    make: () => new FakeContext() as unknown as AudioContext,
    now: () => contexts.at(-1),
  };
}
const quiet: Layer = [new Float32Array(8), new Float32Array(8)];
const make = async (_: ReadingSound) => [quiet, quiet];
const settle = async () => {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
};

test("does nothing at all until a sound is picked", async () => {
  const sound = card();
  const player = new ReadingSoundPlayer(sound.make, make);
  player.set({ sound: null, volume: 0.5, hold: false });
  await settle();
  // Nor for a reader opened with something already playing.
  player.set({ sound: "rain", volume: 0.5, hold: true });
  await settle();
  assert.equal(sound.contexts.length, 0);
});

test("gives way to a video at once and comes back after it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sound = card();
  const player = new ReadingSoundPlayer(sound.make, make);
  player.set({ sound: "rain", volume: 0.5, hold: false });
  await settle();
  const context = sound.now()!;
  assert.ok(context.level > 0);
  assert.equal(context.running.size, 2);

  player.set({ sound: "rain", volume: 0.5, hold: true });
  assert.equal(context.level, 0);
  t.mock.timers.tick(5_000);
  await settle();
  assert.equal(context.state, "suspended", "nothing is worked out while it is quiet");

  player.set({ sound: "rain", volume: 0.8, hold: true });
  assert.equal(context.level, 0, "turning it up does not bring it back");

  player.set({ sound: "rain", volume: 0.8, hold: false });
  await settle();
  assert.equal(context.state, "running");
  assert.ok(context.level > 0);
  assert.equal(sound.contexts.length, 1);
});

test("asked the same again and again, it still comes to rest and never tries twice", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sound = card();
  let tries = 0;
  const player = new ReadingSoundPlayer(sound.make, make);
  player.set({ sound: "rain", volume: 0.5, hold: false });
  await settle();
  for (let i = 0; i < 6; i += 1) {
    player.set({ sound: "rain", volume: 0.5, hold: true });
    t.mock.timers.tick(700);
  }
  await settle();
  assert.equal(sound.now()!.state, "suspended");

  const failing = new ReadingSoundPlayer(sound.make, async () => {
    tries += 1;
    throw new Error("no worker");
  });
  for (let i = 0; i < 6; i += 1) {
    failing.set({ sound: "rain", volume: 0.5, hold: false });
    await settle();
  }
  assert.equal(tries, 1);
});

test("a video that starts while the sound is being made keeps it quiet", async () => {
  const sound = card();
  let ready = (_: Layer[]) => {};
  const player = new ReadingSoundPlayer(sound.make, () => new Promise((done) => (ready = done)));
  player.set({ sound: "fire", volume: 0.5, hold: false });
  player.set({ sound: "fire", volume: 0.5, hold: true });
  ready([quiet, quiet]);
  await settle();
  assert.equal(sound.now()?.level ?? 0, 0);
});

test("only the sound picked last plays, and leaving frees everything", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sound = card();
  const asked: string[] = [];
  const player = new ReadingSoundPlayer(sound.make, async (kind) => {
    asked.push(kind);
    return make(kind);
  });
  for (const kind of ["rain", "fire", "cafe"] as const)
    player.set({ sound: kind, volume: 0.5, hold: false });
  await settle();
  t.mock.timers.tick(5_000);
  await settle();
  const playing = sound.contexts.filter((context) => context.state === "running");
  assert.equal(playing.length, 1);
  assert.equal(playing[0].running.size, 2);
  assert.equal(asked.at(-1), "cafe");

  player.set({ sound: null, volume: 0.5, hold: false });
  t.mock.timers.tick(5_000);
  await settle();
  assert.ok(sound.contexts.every((context) => context.state === "closed"));
});

test("waits for a first click where a page may not make a sound yet", async () => {
  const sound = card({ locked: true });
  const player = new ReadingSoundPlayer(sound.make, make);
  player.set({ sound: "rain", volume: 0.5, hold: false });
  await settle();
  assert.equal(sound.now()!.state, "suspended");
  sound.unlock();
  player.touched();
  await settle();
  assert.equal(sound.now()!.state, "running");
});

test("a browser with no sound, or one that can't be made, does not break reading", async () => {
  const none = new ReadingSoundPlayer(() => null, make);
  none.set({ sound: "rain", volume: 0.5, hold: false });
  const failing = new ReadingSoundPlayer(card().make, async () => {
    throw new Error("no worker");
  });
  failing.set({ sound: "rain", volume: 0.5, hold: false });
  await settle();
  none.touched();
  failing.touched();
});
