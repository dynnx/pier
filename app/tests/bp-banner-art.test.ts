// A picture that is too small for the whole screen is left for a bigger one (BUG 993, as on Mac and Windows).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bpTooSmallForBanner } from "../src/views/big-picture/bp-art.ts";

test("small and upright pictures do not fill the screen while there is a better one", () => {
  assert.equal(bpTooSmallForBanner(480, 270), true, "a thumbnail");
  assert.equal(bpTooSmallForBanner(1000, 1500), true, "a poster");
  assert.equal(bpTooSmallForBanner(1280, 720), false);
  assert.equal(bpTooSmallForBanner(1920, 400), false, "a wide strip is as sharp as it is wide");
  assert.equal(bpTooSmallForBanner(0, 0), false, "not measured");
});

test("both places that fill the TV screen with art ask", () => {
  for (const file of ["bp-ambient.tsx", "queue/use-bp-queue-art.ts"])
    assert.match(
      readFileSync(new URL(`../src/views/big-picture/${file}`, import.meta.url), "utf8"),
      /wide && bpTooSmallForBanner\(img\.naturalWidth, img\.naturalHeight\)/,
    );
});
