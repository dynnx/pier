// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { DEFAULT_DEFAULT_CONFIG, DEFAULT_STREMIO_CONFIG } from "../src/lib/player-chrome.ts";

const source = (path: string) =>
  readFileSync(new URL(`../src/components/player/${path}`, import.meta.url), "utf8") as string;

test("the volume stands left of the play controls in every look of the player", () => {
  const studio = source("studio/transport-studio.tsx");
  assert.equal(studio.split('renderControl("volume"').length, 2, "one volume control");
  assert.ok(studio.indexOf('renderControl("volume"') < studio.indexOf('renderControl("play-pause"'));

  const kids = source("transport-kids.tsx");
  assert.ok(kids.indexOf("<KidsVolume") < kids.indexOf("onClick={onPlayPause}"));

  for (const config of [DEFAULT_DEFAULT_CONFIG, DEFAULT_STREMIO_CONFIG]) {
    const volume = config.controls.find((control) => control.id === "volume");
    assert.equal(volume?.slot, "bottom-left");
  }
});
