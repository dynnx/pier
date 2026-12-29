import assert from "node:assert/strict";
import test from "node:test";
import { sceneLines, sceneParts } from "../src/lib/ai-scene-search.ts";
import {
  cancelSceneJump,
  episodeIsOpen,
  keepReached,
  keptReached,
  reachedUpTo,
  reachedWith,
  sceneJumpWaits,
  setSceneJump,
  showNames,
  takeSceneJump,
  wasReached,
} from "../src/lib/player/scene-search-state.ts";
import {
  episodeSubtitleFiles,
  loadEpisodeScenes,
  searchEpisodes,
} from "../src/lib/subtitles/scene-episodes.ts";
import { buildSceneIndex } from "../src/lib/subtitles/scene-search.ts";
import { neighbourEpisode, sceneTrack } from "../src/lib/subtitles/scene-tracks.ts";

const index = (...lines: string[]) =>
  buildSceneIndex(lines.map((text, i) => ({ start: i * 10, end: i * 10 + 2, text })));

test("what was played counts as seen; what was skipped does not, however small the steps", () => {
  let parts = reachedUpTo(0);
  for (let sec = 0; sec <= 200; sec += 4) parts = reachedWith(parts, sec);
  assert.ok(wasReached(parts, 180));
  assert.ok(!wasReached(parts, 260));
  let skipping = reachedUpTo(0);
  for (let sec = 10; sec <= 600; sec += 10) skipping = reachedWith(skipping, sec);
  assert.ok(!wasReached(skipping, 305));
  parts = reachedWith(parts, 4000);
  assert.ok(wasReached(parts, 4000));
  assert.ok(!wasReached(parts, 2000), "what lies between was never seen");
  assert.ok(wasReached(reachedUpTo(1200), 900), "an earlier sitting counts");
  assert.deepEqual(reachedWith(parts, Number.NaN), parts);
});

test("earlier and watched episodes are open, later ones and specials are not", () => {
  const now = { season: 2, episode: 3 };
  assert.ok(episodeIsOpen({ season: 1, episode: 9 }, now, false));
  assert.ok(episodeIsOpen({ season: 2, episode: 2 }, now, false));
  assert.ok(!episodeIsOpen({ season: 2, episode: 4 }, now, false));
  assert.ok(!episodeIsOpen({ season: 0, episode: 1 }, now, false));
  assert.ok(episodeIsOpen({ season: 3, episode: 1 }, now, true));
});

test("a jump to another episode happens once, only there, and not much later", () => {
  const to = { shows: showNames("tmdb:tv:9", "tt1", "Tideline"), season: 1, episode: 4, sec: 77 };
  setSceneJump(to, 1000);
  assert.equal(takeSceneJump({ ...to, episode: 3 }, 2000), null);
  const other = { shows: showNames("tt2", "tt2", "Another"), season: 1, episode: 4 };
  assert.equal(takeSceneJump(other, 2000), null);
  const file = { shows: showNames("local:7", null, "tideline"), season: 1, episode: 4 };
  assert.equal(takeSceneJump(file, 2000), 77, "a file of the show can have an id of its own");
  assert.equal(takeSceneJump(to, 2000), null);
  setSceneJump(to, 1000);
  assert.equal(takeSceneJump(to, 1000 + 10 * 60_000), null);
  setSceneJump(to, 1000);
  cancelSceneJump({ season: 1, episode: 3 });
  assert.ok(sceneJumpWaits(to, 1000), "leaving another episode's picker changes nothing");
  cancelSceneJump(to);
  assert.equal(takeSceneJump(to, 1000), null);
});

test("what was skipped is still known the next time, until the gap is closed", () => {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  });
  keepReached("a", [[0, 90]]);
  assert.equal(store.size, 0, "watched in one go: nothing to keep");
  keepReached("a", [
    [0, 103],
    [1889.5, 1900],
  ]);
  const kept = keptReached("a")!;
  assert.ok(!wasReached(kept, 412) && wasReached(kept, 1895));
  keepReached("a", [[0, 1900]]);
  assert.equal(keptReached("a"), null);
  store.set("harbor.scene-gaps.v1", '{"a":[[0,"x"]],"b":7}');
  assert.equal(keptReached("a"), null);
  assert.equal(keptReached("b"), null);
});

test("only text files of other episodes are read, each once, the nearest first", () => {
  const files = episodeSubtitleFiles(
    { season: 1, episode: 5 },
    [
      { season: 1, episode: 5, path: "/s/this.srt" },
      { season: 1, episode: 1, path: "/s/1.srt" },
      { season: 1, episode: 1, path: "/s/1.srt" },
    ],
    [
      { season: 1, episode: 4, subtitlePaths: ["/s/4.en.srt", "/s/4.sup"] },
      { season: 1, episode: 6 },
      { season: null, episode: 2, subtitlePaths: ["/s/x.srt"] },
    ] as never,
  );
  assert.deepEqual(
    files.map((file) => file.path),
    ["/s/4.en.srt", "/s/1.srt"],
  );
});

test("files are left out where the show is counted another way than they are", () => {
  const library = [{ season: 1, episode: 4, subtitlePaths: ["/s/4.srt"] }] as never;
  const anime = { season: 1, episode: 2, imdbSeason: 3, imdbEpisode: 2 };
  assert.deepEqual(episodeSubtitleFiles(anime, [], library), []);
});

test("a missing file is left out and the others still come", async () => {
  const files = [1, 2, 3, 4, 5, 6].map((episode) => ({ season: 1, episode, path: `${episode}` }));
  const scenes = await loadEpisodeScenes(files, {
    stopped: () => false,
    read: async (path) => {
      if (path === "2") throw new Error("gone");
      return path === "3" ? null : index("the harbour at night");
    },
  });
  assert.deepEqual(
    scenes.map((one) => one.episode),
    [1, 4, 5, 6],
  );
});

test("two languages of an episode are one group, and near misses stay out", () => {
  const scenes = [
    { season: 1, episode: 2, index: index("Der Leuchtturm", "the lighthouse") },
    { season: 1, episode: 2, index: index("the lighthouse keeper") },
    { season: 1, episode: 1, index: index("the lighthouse") },
    { season: 1, episode: 3, index: index("a keeper of bees") },
  ];
  const found = searchEpisodes(scenes, "lighthouse keeper");
  assert.deepEqual(
    found.map((one) => [one.episode, one.hits[0].text]),
    [[2, "the lighthouse keeper"]],
  );
});

test("another anime episode keeps the numbers of the entry that plays", () => {
  const current = {
    season: 1,
    episode: 2,
    imdbSeason: 3,
    imdbEpisode: 14,
    kitsuStreamId: "kitsu:42:2",
  };
  assert.deepEqual(neighbourEpisode(current, 1, 5), {
    season: 1,
    episode: 5,
    imdbSeason: 3,
    imdbEpisode: 17,
    kitsuStreamId: "kitsu:42:5",
  });
  assert.equal(neighbourEpisode(current, 2, 1), null);
  assert.deepEqual(neighbourEpisode({ season: 1, episode: 1 }, 2, 3), { season: 2, episode: 3 });
});

test("the track on screen is searched, and picture subtitles give way to words", () => {
  const track = (id: string, more: object) =>
    ({ id, label: id, kind: "subtitle", selected: false, ...more }) as never;
  const text = [
    track("forced", { lang: "de", forced: true }),
    track("de", { lang: "de" }),
    track("en", { lang: "en" }),
  ];
  assert.equal(sceneTrack(text, ["de"])?.id, "de");
  assert.equal(
    sceneTrack([...text, track("on", { lang: "fr", selected: true })], ["de"])?.id,
    "on",
  );
  const pictures = track("pgs", { lang: "en", codec: "hdmv_pgs_subtitle", selected: true });
  assert.equal(sceneTrack([...text, pictures], ["de"])?.id, "en");
  assert.equal(sceneTrack([pictures], ["de"]), null);
});

test("the model's answer is read only as lines that exist", () => {
  assert.deepEqual(sceneLines("[4, 2, 4, 99, -1, 1.5]", 10), [4, 2]);
  assert.deepEqual(sceneLines('Thinking [1]...\n```json\n["3", 0]\n```', 10), [3, 0]);
  assert.deepEqual(sceneLines("Sorry, nothing.", 10), []);
  assert.deepEqual(sceneLines("[]", 10), []);
});

test("a very long film is asked about in parts that hold every line whole", () => {
  const cues = Array.from({ length: 4000 }, (_, i) => ({
    start: i,
    end: i + 1,
    text: `Line\n${"word ".repeat(9)}`,
  }));
  const parts = sceneParts(cues);
  assert.ok(parts.length > 1 && parts.every((part) => part.length < 100_000));
  assert.equal(parts.join("").trim().split("\n").length, 4000);
});
