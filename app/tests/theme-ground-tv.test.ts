// The TV's pages do not step aside for a ground (src/lib/theme-ground.ts), so it gets none.
import assert from "node:assert/strict";
import test from "node:test";
import { pinGoogleTv } from "./helpers/google-tv-platform.ts";

pinGoogleTv();
const { DEFAULT_THEME, hasGround } = await import("../src/lib/theme.ts");

test("Google TV keeps the background it had", () => {
  for (const preset of ["nord", "stremio", "studio"] as const)
    assert.equal(hasGround({ ...DEFAULT_THEME, preset }), false);
});
