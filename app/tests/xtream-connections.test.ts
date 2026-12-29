import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The address shapes are what matters here; the request itself is the provider's.
const source = readFileSync(new URL("../src/lib/iptv/xtream.ts", import.meta.url), "utf8");
const literal = /const match = \/(.+)\/i\.exec\(/.exec(source.replace(/\s+/g, " "));

test("the account is found in the address of a channel, a film and an episode", () => {
  assert.ok(literal, "the pattern is where it was");
  const pattern = new RegExp(literal[1], "i");
  for (const kind of ["", "live/", "movie/", "series/"]) {
    const found = pattern.exec(`http://tv.test:8080/${kind}sam/pass/123.mkv`);
    assert.deepEqual(found?.slice(1), ["http://tv.test:8080", "sam", "pass"], kind);
  }
  assert.equal(pattern.exec("https://files.test/films/one.mkv"), null);
});
