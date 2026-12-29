import assert from "node:assert/strict";
import test from "node:test";
import { groupInstalled, INSTALLED_GROUPS } from "../src/lib/addons-store/installed-groups.ts";
import { coversOfPlugin } from "../src/lib/addons-store/link-kind.ts";
import type { AddonCover } from "../src/lib/addons-store/link-kind.ts";

const row = (key: string, ...covers: AddonCover[]) => ({ key, covers });

test("every add-on stands in one group, whatever else it can do", () => {
  const rows = [
    row("films", "video", "anime", "subtitles"),
    row("anime", "anime"),
    row("manga", "manga", "comics"),
    row("comics", "comics"),
    row("books", "books"),
    row("tv", "live"),
    row("sport", "sports", "live"),
    row("words", "subtitles"),
    row("site", "sites"),
    row("odd"),
  ];
  const groups = groupInstalled(rows);
  assert.deepEqual(
    groups.map((group) => [group.id, group.rows.map((one) => one.key)]),
    [
      ["anime", ["anime"]],
      ["manga", ["manga", "comics"]],
      ["video", ["films"]],
      ["books", ["books"]],
      ["live", ["tv", "sport"]],
      ["subtitles", ["words"]],
      ["sites", ["site"]],
      ["other", ["odd"]],
    ],
  );
  assert.equal(
    groups.reduce((n, group) => n + group.rows.length, 0),
    rows.length,
  );
});

test("a channel list with films in it too is still for films, and empty groups are left out", () => {
  assert.deepEqual(
    groupInstalled([row("a", "video", "live")]).map((group) => group.id),
    ["video"],
  );
  assert.deepEqual(groupInstalled([]), []);
  assert.equal(new Set(INSTALLED_GROUPS).size, INSTALLED_GROUPS.length);
});

test("the order somebody gave their add-ons stays inside a group", () => {
  const rows = [row("b", "video"), row("x", "anime"), row("a", "video")];
  const films = groupInstalled(rows).find((group) => group.id === "video")!;
  assert.deepEqual(
    films.rows.map((one) => one.key),
    ["b", "a"],
  );
});

test("a video plugin that speaks only of anime counts as anime", () => {
  const of = (words: string) =>
    coversOfPlugin("stream", "provider-script", ["movie", "series"], words);
  assert.deepEqual(of("Kite Anime with subtitles or English voices."), ["anime"]);
  assert.deepEqual(of("Kite Films, series and anime."), ["video"]);
  assert.deepEqual(of("Kite Animated things"), ["video"]);
  assert.deepEqual(coversOfPlugin("manga", "aidoku", [], "Anime"), ["manga"]);
});
