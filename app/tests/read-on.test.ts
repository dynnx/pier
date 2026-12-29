import assert from "node:assert/strict";
import test from "node:test";
import type { FranchiseEntry } from "@/lib/providers/anime-detail";
import { carriedStart } from "../src/lib/manga/carried-chapter";
import { chapterAfterSeason, seasonOf } from "../src/lib/manga/read-on";

const part = (id: number, name: string, more: Partial<FranchiseEntry> = {}): FranchiseEntry => ({
  meta: { id: `kitsu:${id}`, type: "series", name },
  year: 2000 + id,
  startDate: `${2000 + id}-01-01`,
  episodeCount: 12,
  subtype: "TV",
  isCurrent: false,
  isUpcoming: false,
  ...more,
});

test("the chapter after a season's end is named only from that season's own words", () => {
  const info = {
    animeStart: "Vol 1, Chap 1 (S1) / Vol 7, Chap 61 (S2)",
    animeEnd: "Vol 7, Chap 60 (S1) / Vol 9, Chap 80 (S2)",
  };
  assert.equal(chapterAfterSeason(info, 1, false), 61);
  assert.equal(chapterAfterSeason(info, 2, false), 81);
  assert.equal(chapterAfterSeason(info, 3, false), null);
  assert.equal(chapterAfterSeason({}, 1, true), null);
});

test("a season that stops in the middle of a chapter goes on in that chapter", () => {
  assert.equal(
    chapterAfterSeason({ animeEnd: "Chap 54 Page 4 (S1) / Chap 97 (S2)" }, 1, false),
    54,
  );
});

test("a season without a number is only believed for the only season", () => {
  const info = { animeStart: "Vol 1, Chap 1", animeEnd: "Vol 12, Chap 99" };
  assert.equal(chapterAfterSeason(info, 1, true), 100);
  assert.equal(chapterAfterSeason(info, 1, false), null);
});

test("anything unclear, changed or in parts names no chapter", () => {
  for (const animeEnd of [
    "Vol 18, Chap 71 (S3P1) / Vol 22, Chap 90 (S3P2)",
    "Vol 8, Chap 33 (S1 + OVA 1)",
    "Vol 12, Chap 107 (Abridged after Chap 59/EP25 with a changed ending, Skips Chap 108)",
    "Chap 60 (S1) / Chap 64 (S1)",
    "Chap 60-62 (S1)",
    "Chap 60 (S1) / something new",
    "Vol 5 (S1)",
    "Chap 60 (Movie 1)",
    "~Chap 60 (S1)",
    "",
  ])
    for (const season of [1, 3])
      assert.equal(chapterAfterSeason({ animeEnd }, season, true), null, animeEnd);
});

test("half chapters are not guessed over, and seasons that disagree name nothing", () => {
  assert.equal(chapterAfterSeason({ animeEnd: "Chap 60.5 (S1)" }, 1, false), null);
  assert.equal(
    chapterAfterSeason(
      { animeStart: "Chap 1 (S1) / Chap 70 (S2)", animeEnd: "Chap 60 (S1) / Chap 90 (S2)" },
      1,
      false,
    ),
    null,
  );
  assert.equal(chapterAfterSeason({ animeEnd: "Chap 90 (S1) / Chap 60 (S2)" }, 2, false), null);
});

test("which season a part is comes from its name, and from the first for the one without a number", () => {
  const all = [part(1, "Lamps"), part(2, "Lamps Season 2"), part(3, "Lamps 3rd Season")];
  assert.deepEqual(
    all.map((p) => seasonOf(p, all)),
    [1, 2, 3],
  );
  const roman = [part(1, "Lamps"), part(2, "Lamps II"), part(3, "Lamps 3")];
  assert.deepEqual(
    roman.map((p) => seasonOf(p, roman)),
    [1, 2, 3],
  );
});

test("a part whose season can't be told has no number", () => {
  const all = [
    part(1, "Lamps"),
    part(2, "Lamps Season 2"),
    part(3, "Lamps Season 2 Part 2"),
    part(4, "Lamps: Lantern District Arc"),
    part(5, "Lamps Final Season"),
    part(6, "Lamps the Movie", {
      subtype: "movie",
      meta: { id: "kitsu:6", type: "movie", name: "Lamps the Movie" },
    }),
  ];
  assert.deepEqual(
    all.map((p) => seasonOf(p, all)),
    [1, null, null, null, null, null],
  );
  const halves = [part(1, "Lamps"), part(2, "Lamps Part 2")];
  assert.deepEqual(
    halves.map((p) => seasonOf(p, halves)),
    [null, null],
  );
  const hundred = [part(1, "Mob 100"), part(2, "Mob 100 II")];
  assert.deepEqual(
    hundred.map((p) => seasonOf(p, hundred)),
    [1, 2],
  );
  const twins = [part(1, "Lamps Season 2"), part(2, "Lamps 2")];
  assert.deepEqual(
    twins.map((p) => seasonOf(p, twins)),
    [null, null],
  );
});

test("a chapter known only by its number opens in any source that has it, at that chapter", () => {
  const chapters = ["60", "61", "62"].map((chapter) => ({
    id: `src::${chapter}`,
    chapter,
    language: "en",
  })) as never;
  const place = { id: "al::30500", chapterId: "", chapterNumber: "61" };
  assert.equal(carriedStart(place, chapters, chapters)?.index, 1);
  assert.equal(carriedStart(place, [], chapters)?.index, 1);
  assert.equal(carriedStart({ ...place, chapterNumber: "99" }, chapters, chapters), null);
});

test("a chapter that isn't out, or that the lists disagree about, is never named", () => {
  const over = { animeEnd: "Vol 11, Chap 44", latestChapter: 44, completed: true };
  assert.equal(chapterAfterSeason(over, 1, true), null);
  assert.equal(chapterAfterSeason({ ...over, latestChapter: undefined }, 1, true), null);
  assert.equal(chapterAfterSeason({ ...over, latestChapter: 45 }, 1, true), 45);
  // An end before its own season's start, and chapters that begin again in every volume.
  const odd = { animeStart: "Chap 1 (S1) / Chap 61 (S2)", animeEnd: "Chap 50 (S2)" };
  assert.equal(chapterAfterSeason(odd, 2, false), null);
  assert.equal(chapterAfterSeason({ animeEnd: "Vol 3, Chap 5 (S1)" }, 1, true), null);
});

test("half a season is never a season, whatever the other half is called", () => {
  for (const half of [
    "Lamps Part II",
    "Lamps Part Two",
    "Lamps Cour II",
    "Lamps 2nd Half",
    "Lamps Second Half",
    "Lamps Second Cour",
    "Lamps Kouhan",
    "Lamps -Kouhen-",
  ]) {
    const all = [part(1, "Lamps"), part(2, half)];
    assert.deepEqual(
      all.map((p) => seasonOf(p, all)),
      [null, null],
      half,
    );
    // Known only from the relations of the first.
    assert.equal(seasonOf(all[0], [all[0]], [half]), null, half);
  }
});
