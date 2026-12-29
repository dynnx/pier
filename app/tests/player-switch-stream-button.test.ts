// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import { canPickSource } from "../src/lib/player/can-pick-source.ts";
import { DEFAULT_DEFAULT_CONFIG, DEFAULT_STREMIO_CONFIG } from "../src/lib/player-chrome.ts";

const studio = readFileSync(
  new URL("../src/components/player/studio/transport-studio.tsx", import.meta.url),
  "utf8",
) as string;

test("Switch stream has its own button on the bar in every look of the player", () => {
  assert.equal(studio.split('renderControl("pick-another"').length, 2, "one button in Studio");
  assert.ok(
    studio.indexOf('renderControl("pick-another"') < studio.indexOf('renderControl("audio-menu"'),
  );
  const placed = studio.slice(studio.indexOf("const PLACED"), studio.indexOf("const PINNED"));
  assert.ok(placed.includes('"pick-another"'), "not a second time in the extra controls");

  for (const config of [DEFAULT_DEFAULT_CONFIG, DEFAULT_STREMIO_CONFIG]) {
    const button = config.controls.find((control) => control.id === "pick-another");
    assert.equal(button?.slot, "bottom-right");
    assert.ok(!button?.hidden);
  }
});

const source = (path: string) =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8") as string;

test("choosing another source is on the bar only, not in the settings menu too", () => {
  const menu = source("components/player/studio/studio-settings-menu.tsx");
  assert.doesNotMatch(menu, /onPickAnother|canPickAnother|Choose another source/);
});

test("the button says what it does, and a narrow window does not take it away", () => {
  for (const file of ["control-renderer", "control-renderer-stremio", "custom-icon-renderer"]) {
    const code = source(`components/player/transport/${file}.tsx`);
    const cases = code.split('case "pick-another":').slice(1);
    assert.ok(cases.length > 0, file);
    for (const rest of cases) {
      const own = rest.slice(0, rest.indexOf("case "));
      assert.match(own, /if \(!ctx\.canPickAnother\) return null;/, file);
      assert.doesNotMatch(own, /ctx\.tight/, file);
      assert.match(own, /"Choose another source"/, file);
      assert.doesNotMatch(own, /"Switch stream"/, file);
    }
  }
});

test("there is no button where there is no other source", () => {
  const film = "tt15239678";
  assert.equal(canPickSource({ live: false, metaId: film, guideAllowed: false }), true);
  assert.equal(canPickSource({ live: false, metaId: "vod:site:a:1", guideAllowed: true }), false);
  assert.equal(canPickSource({ live: false, metaId: "local:own:a:1", guideAllowed: true }), false);
  assert.equal(canPickSource({ live: true, metaId: "iptv:1", guideAllowed: true }), true);
  assert.equal(canPickSource({ live: true, metaId: "iptv:1", guideAllowed: false }), false);
});

test("a downloaded film and a file from the disk keep the button", () => {
  for (const metaId of ["tt15239678", "kitsu:46474", "local:C:\\Films\\film.mkv", undefined])
    assert.equal(canPickSource({ live: false, metaId, guideAllowed: false }), true, metaId);
  const player = source("views/player.tsx");
  const from = player.indexOf("canPickSource({", player.indexOf("canPickAnother:"));
  assert.ok(from > 0);
  assert.doesNotMatch(player.slice(from, player.indexOf("})", from)), /isLocalSrc/);
});
