import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRecap,
  longBreak,
  recapRows,
  splitSentences,
  storyLines,
  type RecapRow,
} from "../src/lib/recap/build.ts";
import type { PlayEpisode } from "../src/lib/view.tsx";

const ep = (season: number, episode: number, more: Partial<PlayEpisode> = {}): PlayEpisode => ({
  season,
  episode,
  name: `Name of ${season}-${episode}`,
  overview: `Story of ${season}-${episode}. Second line of ${season}-${episode}. Third line of ${season}-${episode}.`,
  still: `https://image.tmdb.org/t/p/w300/pic-${season}-${episode}.jpg`,
  ...more,
});
const rows = (list: PlayEpisode[], seen: (e: PlayEpisode) => boolean, id = "tt1"): RecapRow[] =>
  recapRows([{ id, episodes: list }], (e) => seen(e));
const all = (n: number, from = 1, season = 1) =>
  Array.from({ length: n }, (_, i) => ep(season, from + i));
const shown = (r: ReturnType<typeof buildRecap>) => JSON.stringify([r?.parts, r?.whole, r?.upTo]);

test("only watched episodes are told, and nothing after the last one", () => {
  const list = [...all(10), ...all(10, 1, 2)];
  const recap = buildRecap(rows(list, (e) => e.season === 1 && e.episode <= 6))!;
  assert.deepEqual([recap.upTo.season, recap.upTo.episode], [1, 6]);
  const text = shown(recap);
  for (const e of list.filter((e) => e.season === 2 || e.episode > 6)) {
    assert.ok(!text.includes(`${e.season}-${e.episode}.`), `${e.season}-${e.episode}`);
    assert.ok(!text.includes(`Name of ${e.season}-${e.episode}"`));
    assert.ok(!text.includes(`pic-${e.season}-${e.episode}.jpg`));
  }
  assert.equal(recap.parts.at(-1)!.episode, 6);
});

test("an episode skipped on the way is not told", () => {
  const recap = buildRecap(rows(all(10), (e) => e.episode <= 6 && e.episode !== 5))!;
  assert.ok(!shown(recap).includes("1-5"));
});

test("going on from an earlier episode stops before it, though later ones were seen", () => {
  const list = all(10);
  const seen = rows(list, (e) => e.episode <= 8);
  const recap = buildRecap(seen, { going: (r) => r.episode === 4 })!;
  assert.equal(recap.upTo.episode, 3);
  assert.ok(!/1-[4-9]/.test(shown(recap)));
  // The episode being played was seen before: it is not told either.
  assert.equal(buildRecap(seen, { going: (r) => r.episode === 8 })!.upTo.episode, 7);
  // On the page the last one played, finished, is part of what was seen.
  assert.equal(
    buildRecap(seen, { going: (r) => r.episode === 8, finished: true })!.upTo.episode,
    8,
  );
  // Another device got further than the last one played on this one.
  assert.equal(
    buildRecap(seen, { going: (r) => r.episode === 4, finished: true })!.upTo.episode,
    8,
  );
});

test("the episode being played is not in the list: no recap", () => {
  const seen = rows(all(5), (e) => e.episode <= 3);
  assert.equal(buildRecap(seen, { going: (r) => r.episode === 77, must: true }), null);
  assert.equal(buildRecap(seen, { going: (r) => r.episode === 77 })!.upTo.episode, 3);
});

test("one episode ticked far ahead by mistake is not the place in the story", () => {
  const list = [1, 2, 3, 4, 5].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8].map((e) => ep(s, e)));
  const seen = rows(
    list,
    (e) => (e.season === 1 && e.episode <= 5) || (e.season === 5 && e.episode === 1),
  );
  const next = (r: RecapRow) => r.season === 5 && r.episode === 2;
  for (const options of [{}, { going: next, finished: true }]) {
    const recap = buildRecap(seen, options)!;
    assert.deepEqual([recap.upTo.season, recap.upTo.episode], [1, 5]);
    assert.ok(!shown(recap).includes("5-1"));
  }
  // Whoever really goes on there has seen it.
  assert.equal(buildRecap(seen, { going: next, must: true })!.upTo.season, 5);
  // A few skipped episodes are only skipped, and two in a row are no slip.
  assert.equal(
    buildRecap(rows(all(10), (e) => e.episode <= 3 || e.episode === 7))!.upTo.episode,
    7,
  );
  assert.equal(
    buildRecap(rows(all(20), (e) => e.episode <= 3 || e.episode === 14 || e.episode === 15))!.upTo
      .episode,
    15,
  );
});

test("specials never count as the last one watched", () => {
  const list = [ep(0, 1), ep(0, 9), ...all(6)];
  const recap = buildRecap(rows(list, (e) => e.season === 0 || e.episode <= 2))!;
  assert.deepEqual([recap.upTo.season, recap.upTo.episode], [1, 2]);
  assert.ok(!shown(recap).includes("0-"));
  // An anime entry's special carries the show's own season 0.
  const anime = [ep(1, 1), ep(1, 2, { imdbSeason: 0, imdbEpisode: 4 }), ep(1, 3)];
  assert.equal(buildRecap(rows(anime, (e) => e.episode <= 2, "kitsu:1"))!.upTo.episode, 1);
});

test("anime: absolute numbers and later seasons keep their own order and label", () => {
  const list = all(30).map((e) => ({
    ...e,
    imdbSeason: e.episode <= 12 ? 1 : 2,
    imdbEpisode: e.episode <= 12 ? e.episode : e.episode - 12,
    absoluteNumber: e.episode,
  }));
  const recap = buildRecap(rows(list, (e) => e.episode <= 15, "kitsu:1"))!;
  assert.deepEqual([recap.upTo.season, recap.upTo.episode, recap.upTo.absolute], [2, 3, 15]);
  assert.ok(!/1-(1[6-9]|2\d|30)\b/.test(shown(recap)));
});

test("anime: every season is an entry that starts at 1; the entries go by the story", () => {
  const s1 = { id: "kitsu:1", episodes: all(12).map((e) => ({ ...e, name: `A${e.episode}` })) };
  const s2 = {
    id: "kitsu:2",
    episodes: all(12).map((e) => ({
      ...e,
      name: `B${e.episode}`,
      overview: `Later ${e.episode}. More ${e.episode}.`,
      still: undefined,
      imdbSeason: 2,
      imdbEpisode: e.episode,
    })),
  };
  const seen = (e: PlayEpisode, id: string) => id === "kitsu:1" || e.episode <= 2;
  const both = recapRows([s1, s2], seen);
  const recap = buildRecap(both)!;
  assert.deepEqual([recap.upTo.season, recap.upTo.episode], [2, 2]);
  assert.ok(!/Later ([3-9]|1\d)/.test(shown(recap)));
  // Starting season 2: the recap is the end of season 1.
  const start = buildRecap(
    recapRows([s1, s2], (e, id) => id === "kitsu:1"),
    { going: (r) => r.id === "kitsu:2" && r.episode === 1, must: true },
  )!;
  assert.equal(start.upTo.episode, 12);
  assert.ok(!shown(start).includes("Later"));
});

test("a text, picture or name shared with an episode not seen, or of the show itself, is dropped", () => {
  const list = [
    ep(1, 1, { overview: "The show in one line." }),
    ep(1, 2, { overview: "TBA", name: "Episode 2" }),
    ep(1, 3, { still: "https://image.tmdb.org/t/p/original/show.jpg?x=1" }),
    ep(1, 4, { overview: "Both parts at once.", still: "https://x.test/both.jpg" }),
    ep(1, 5, { overview: "Both  parts at once.", still: "https://x.test/both.jpg" }),
  ];
  const recap = buildRecap(
    rows(list, (e) => e.episode <= 4),
    {
      showTexts: ["The show in  one line."],
      showArt: ["https://image.tmdb.org/t/p/w1280/show.jpg"],
    },
  )!;
  const text = shown(recap);
  assert.ok(!text.includes("The show in one line"));
  assert.ok(!text.includes("TBA"));
  assert.ok(!text.includes("Both"));
  assert.ok(!text.includes("both.jpg"));
  assert.ok(!text.includes("show.jpg"));
  // Its text is shared, so the stop is still episode 4, told by what came before.
  assert.equal(recap.upTo.episode, 4);
  assert.deepEqual(
    recap.parts.map((p) => p.episode),
    [3],
  );
});

test("nothing watched, nothing told, nothing left: no recap", () => {
  assert.equal(buildRecap([]), null);
  assert.equal(buildRecap(rows(all(5), () => false)), null);
  assert.equal(buildRecap(rows(all(5), () => true)), null);
  assert.equal(
    buildRecap(
      rows(
        all(5).map((e) => ({ ...e, overview: undefined })),
        (e) => e.episode < 3,
      ),
    ),
    null,
  );
});

test("short: the last few, the last one in full, and how earlier seasons ended", () => {
  const list = [...all(10), ...all(10, 1, 2), ...all(10, 1, 3)];
  const recap = buildRecap(rows(list, (e) => e.season < 3 || e.episode <= 6))!;
  assert.deepEqual(
    recap.parts.map((p) => `${p.season}-${p.episode}`),
    ["1-10", "2-10", "3-3", "3-4", "3-5", "3-6"],
  );
  assert.equal(recap.parts.at(-1)!.lines.length, 3);
  assert.equal(recap.parts[2].lines.length, 2);
});

test("thousands of episodes: still short, and quick", () => {
  const list = all(4000);
  const at = performance.now();
  const recap = buildRecap(rows(list, (e) => e.episode <= 3999))!;
  assert.ok(performance.now() - at < 1500);
  assert.equal(recap.parts.length, 4);
  const lines = storyLines(recap.whole);
  assert.ok(lines.reduce((n, l) => n + l.text.length, 0) <= 24_000);
  assert.equal(lines.at(-1)!.part.episode, 3999);
  assert.equal(lines[0].part.episode, 1);
});

test("sentences split in other languages", () => {
  assert.deepEqual(splitSentences("彼は去った。彼女は残った。"), [
    "彼は去った。",
    "彼女は残った。",
  ]);
  assert.equal(splitSentences("Dr. No kam. Dann ging er!").at(-1), "Dann ging er!");
});

test("a long break: known and long enough", () => {
  const now = Date.UTC(2026, 11, 26);
  const day = 86_400_000;
  assert.equal(longBreak(0, 21, now), false);
  assert.equal(longBreak(now - 20 * day, 21, now), false);
  assert.equal(longBreak(now - 22 * day, 21, now), true);
  assert.equal(longBreak(now + day, 21, now), false);
});

test("settings saved by an older Pier offer the recap, and off stays off", async () => {
  const { DEFAULT } = await import("../src/lib/settings/defaults");
  const { parseStoredSettings } = await import("../src/lib/settings/load");
  const { recapOffers: _new, ...old } = DEFAULT;
  assert.equal(parseStoredSettings(JSON.stringify(old)).settings.recapOffers, true);
  const off = JSON.stringify({ ...DEFAULT, recapOffers: false });
  assert.equal(parseStoredSettings(off).settings.recapOffers, false);
});
