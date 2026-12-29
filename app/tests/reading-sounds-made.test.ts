import assert from "node:assert/strict";
import test from "node:test";
import {
  makeSound,
  READING_SOUNDS,
  SOUND_RATE,
  type Layer,
} from "../src/lib/reading-sounds/make.ts";

// Read as numbers only: nothing here is ever played.
const rms = (part: Float32Array) =>
  Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
const db = (value: number) => 20 * Math.log10(value);
const made = new Map(READING_SOUNDS.map((kind) => [kind, makeSound(kind)]));

/** How loud a sound is below and above a pitch, by a plain one-pole filter. */
function balance(layer: Layer, pitch: number) {
  const k = 1 - Math.exp((-2 * Math.PI * pitch) / SOUND_RATE);
  let held = 0;
  let low = 0;
  let high = 0;
  for (const v of layer[0]) {
    held += (v - held) * k;
    low += held * held;
    high += (v - held) ** 2;
  }
  return db(Math.sqrt(low / high));
}

test("every sound is soft, about as loud as the others and never clips", () => {
  for (const [kind, layers] of made) {
    for (const side of [0, 1] as const) {
      const power = layers.reduce((sum, layer) => sum + rms(layer[side]) ** 2, 0);
      const level = db(Math.sqrt(power));
      assert.ok(level > -32 && level < -22, `${kind} is at ${level.toFixed(1)} dB`);
      let peak = 0;
      for (const layer of layers) {
        let most = 0;
        for (const v of layer[side]) {
          assert.ok(Number.isFinite(v));
          most = Math.max(most, Math.abs(v));
        }
        peak += most;
      }
      assert.ok(peak < 0.5, `${kind} peaks at ${peak}`);
    }
  }
});

test("a loop has no click where it starts again, and no gap", () => {
  for (const [kind, layers] of made)
    for (const layer of layers)
      for (const part of layer) {
        const steps = [...part.slice(1, 20_000)].map((v, i) => Math.abs(v - part[i]));
        const most = Math.max(...steps);
        const seam = Math.abs(part[0] - part[part.length - 1]);
        assert.ok(seam <= most * 1.5 + 0.002, `${kind} jumps ${seam} where it starts again`);
      }
  for (const [kind, [bed]] of made) {
    const second = SOUND_RATE;
    const whole = rms(bed[0]);
    for (let at = 0; at + second <= bed[0].length; at += second) {
      const here = rms(bed[0].subarray(at, at + second));
      assert.ok(
        here > whole * 0.4 && here < whole * 2.2,
        `${kind} at ${at / second}s: ${here / whole}`,
      );
    }
    // The two loops only meet again after many minutes, so it does not sound like one.
    const [a, b] = made.get(kind)!.map((layer) => layer[0].length / SOUND_RATE);
    assert.ok(a !== b && a > 10 && b > 10);
  }
});

test("they are different sounds: rain is bright, a fire and a cafe are dark", () => {
  const rain = balance(made.get("rain")![0], 900);
  const fire = balance(made.get("fire")![0], 900);
  const cafe = balance(made.get("cafe")![0], 900);
  assert.ok(rain < 0, `rain ${rain}`);
  assert.ok(fire > 6, `fire ${fire}`);
  assert.ok(cafe > 2, `cafe ${cafe}`);
  // Both ears hear it, and not the same thing.
  for (const [kind, [bed]] of made) {
    let both = 0;
    for (let i = 0; i < bed[0].length; i += 1) both += bed[0][i] * bed[1][i];
    const alike = both / bed[0].length / (rms(bed[0]) * rms(bed[1]));
    assert.ok(alike < 0.95, `${kind} is the same in both ears`);
  }
});
