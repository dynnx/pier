// Pier Beta serves on its own port: what it tells other computers must be that one, not the normal Pier's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Pier announces the port it serves on", () => {
  const src = readFileSync(new URL("../src/components/play-on-lan.ts", import.meta.url), "utf8");
  assert.match(src, /port: opts\.port \?\? OWN_WEB_PORT/);
  assert.doesNotMatch(src, /(?<!OWN_)WEB_PORT/);
});
