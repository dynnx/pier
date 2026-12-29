// Google TV keeps the search page it had.
import assert from "node:assert/strict";
import { test } from "node:test";

test("the wall is for the Studio look on a computer or in a browser, not for Google TV", async () => {
  const window = {};
  Object.assign(globalThis, { window });
  Object.assign(window, {
    isTauri: true,
    __TAURI_INTERNALS__: {},
    __TAURI_OS_PLUGIN_INTERNALS__: { platform: "android" },
  });
  Object.assign(globalThis, { isTauri: true });
  Object.defineProperty(navigator, "userAgent", {
    value: "Mozilla/5.0 (Linux; Android 14; Google TV Streamer) AppleWebKit/537.36",
    configurable: true,
  });
  const { isAndroidTv } = await import("../src/lib/platform.ts");
  const { searchWallHere } = await import("../src/components/search/wall/search-wall-here.ts");
  assert.equal(isAndroidTv(), true);
  assert.equal(searchWallHere(), false);
});
