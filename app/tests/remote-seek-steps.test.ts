import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { seekSteps } from "../src/views/mobile/seek-steps.ts";

const at = (positionSec: number, mediaId = "tt1") => ({
  positionSec,
  durationSec: 3600,
  mediaId,
  episode: null,
});

test("quick presses of the 10 second buttons all count (BUG 370)", () => {
  const step = seekSteps();
  assert.equal(step(at(100), 10, 0), 110);
  assert.equal(step(at(100), 10, 200), 120);
  assert.equal(step(at(100.4), 10, 400), 130);
  // The first one has arrived by now, the others are still on their way.
  assert.equal(step(at(110), 10, 600), 140);
  assert.equal(step(at(110), -10, 800), 130);
});

test("once the place has caught up, or after a while, it counts from there", () => {
  const step = seekSteps();
  step(at(100), 10, 0);
  assert.equal(step(at(111), 10, 900), 121);
  assert.equal(step(at(300), 10, 9_000), 310);
  assert.equal(step(at(5, "tt2"), 10, 9_100), 15, "another title");
  assert.equal(step(at(4, "tt3"), -10, 9_200), 0);
});

test("many presses don't run past the end", () => {
  const step = seekSteps();
  step(at(3580), 10, 0);
  assert.equal(step(at(3580), 10, 100), 3599);
  assert.equal(step(at(3580), 10, 200), 3599);
  assert.equal(step(at(3580), -10, 300), 3589);
});

test("both remotes count this way", () => {
  for (const file of ["mobile/dpad-remote.tsx", "remote-app.tsx"])
    assert.match(
      readFileSync(new URL(`../src/views/${file}`, import.meta.url), "utf8"),
      /stepTo\(snapshot, /,
    );
});
