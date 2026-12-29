import * as sourceKinds from "../src/lib/streams/source-kinds.ts";
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";
import { noFiller } from "./helpers/no-filler.mjs";

const library = await import("../src/lib/local-library.ts");
const toPlay = await import("../src/lib/local-library/to-play.ts");
const { localPlayerSrc } = await import("../src/lib/local-library/player-src.ts");

type Src = ReturnType<typeof localPlayerSrc>;
type Episode = NonNullable<Src["episode"]>;

const two = (n: number) => String(n).padStart(2, "0");
function file(season: number, episode: number, end = episode, title = "Star Hunters") {
  const name = `${title} S${two(season)}E${two(episode)}${end > episode ? `-E${two(end)}` : ""}.mkv`;
  return {
    id: name,
    path: `/shows/${name}`,
    filename: name,
    title,
    year: 2020,
    type: "show" as const,
    season,
    episode,
    ...(end > episode && { episodeEnd: end }),
    imdbId: title === "Star Hunters" ? "tt7" : undefined,
    addedAt: 1,
  };
}
type Entry = ReturnType<typeof file>;

/** The list counts the second season as 1x1 and on. */
const listed = (episode: number): Episode => ({
  season: 1,
  episode,
  imdbSeason: 2,
  imdbEpisode: episode,
  kitsuStreamId: `kitsu:9:${episode}`,
});
const chosen = (episode: number): Episode => ({ ...listed(episode), sourceMetaId: "kitsu:9" });

async function press(
  way: "prev" | "next",
  files: Entry[],
  src: Src,
  list: { prev: Episode | null; next: Episode | null; nextMeta?: Src["meta"] },
) {
  for (const old of library.readLocalLibrary()) library.removeLocalEntry(old.id);
  library.addLocalEntries(files, true);
  const played: Src[] = [];
  const picker: unknown[] = [];
  const hook = hookHarness(
    "src/views/player/hooks/use-episode-navigation.ts",
    "useEpisodeNavigation",
    {
      "@/lib/streams/source-kinds": sourceKinds,
      "@/lib/cinemeta": { isAddonNativeMeta: () => false },
      "@/lib/series-episodes": { fetchAdjacentEpisodes: async () => list },
      "@/lib/hidden-episodes": { isEpisodeHidden: () => false },
      "@/lib/skip-filler": noFiller,
      "@/lib/local-library": library,
      "@/lib/local-library/to-play": toPlay,
      "@/lib/player/local-url": { isLocalUrl: () => true },
      "@/views/library/local-tab/show-group": { localPlayerSrc },
      "@/lib/download/completed-episode-source": { completedEpisodeSource: async () => null },
    },
  );
  const props = {
    src,
    settings: {},
    inRoom: false,
    isHost: false,
    openPicker: (...args: unknown[]) => picker.push(args),
    replacePlayerSrc: (next: Src) => played.push(next),
  };
  hook.render(props);
  await flushPromises();
  const shown = hook.render(props);
  shown.goToEpisode(shown.adjacent[way]);
  for (let i = 0; i < 6; i++) await flushPromises();
  return { played: played[0], picker, offered: shown.adjacent[way] };
}

const seasons = [file(1, 4), file(1, 5), file(1, 6), file(2, 4), file(2, 5), file(2, 6)];

test("Next and Previous stay in the season of the file that plays", async () => {
  const src = localPlayerSrc(file(2, 5), true, chosen(5));
  const list = { prev: listed(4), next: listed(6) };
  const next = (await press("next", seasons, src, list)).played;
  assert.equal(next.url, file(2, 6).path);
  assert.equal(next.episode?.episode, 6);
  assert.equal(next.episode?.imdbSeason, 2);
  assert.equal(next.episode?.sourceMetaId, "kitsu:9");
  assert.deepEqual(next.episodeSpan, { season: 1, episode: 6, episodeEnd: 6 });
  assert.equal((await press("prev", seasons, src, list)).played.url, file(2, 4).path);
});

test("a season that is not on disk is looked for, never played from another one", async () => {
  const src = localPlayerSrc(file(2, 5), true, chosen(5));
  const files = [file(1, 5), file(1, 6), file(2, 5)];
  const got = await press("next", files, src, { prev: null, next: listed(6) });
  assert.equal(got.played, undefined);
  assert.equal(got.picker.length, 1);
});

test("a list without the show's own numbers goes on from the file that plays", async () => {
  const bare = (episode: number): Episode => ({
    season: 1,
    episode,
    kitsuStreamId: `kitsu:9:${episode}`,
  });
  const src = { ...localPlayerSrc(file(2, 5), true, bare(5)) };
  const got = await press("next", seasons, src, { prev: null, next: bare(6) });
  assert.equal(got.played.url, file(2, 6).path);
});

test("past the end of the list the next file on disk follows, and isn't put in that list", async () => {
  const files = [file(1, 5), file(1, 6), file(2, 5), file(2, 6), file(3, 1)];
  const src = localPlayerSrc(file(2, 6), true, chosen(6));
  const got = await press("next", files, src, { prev: null, next: null });
  assert.equal(got.played.url, file(3, 1).path);
  assert.equal(got.played.episode?.season, 3);
  assert.equal(got.played.episode?.sourceMetaId, undefined);
  const first = localPlayerSrc(file(2, 5), true, chosen(5));
  const back = await press("prev", files, first, { prev: null, next: null });
  assert.equal(back.played.url, file(1, 6).path);
  assert.equal(back.played.episode?.sourceMetaId, undefined);
});

test("ordinary shows go on as before, also after a double file", async () => {
  const files = [file(2, 4), file(2, 5, 6), file(2, 7), file(3, 1)];
  const src = localPlayerSrc(files[1], false, { season: 2, episode: 5 });
  const listedNext = await press("next", files, src, {
    prev: null,
    next: { season: 2, episode: 7 },
  });
  assert.equal(listedNext.played.url, files[2].path);
  const byFile = await press("next", files, src, { prev: null, next: null });
  assert.deepEqual(byFile.offered, { season: 2, episode: 7 });
  assert.equal(byFile.played.url, files[2].path);
  assert.equal(
    (await press("prev", files, src, { prev: null, next: null })).played.url,
    files[0].path,
  );
});

test("a later part kept under its own name still counts from 1", async () => {
  const part = file(1, 1, 1, "Star Hunters Part 2");
  const src = localPlayerSrc(file(1, 6), true, { ...listed(6), imdbSeason: 1 });
  const got = await press("next", [file(1, 1), file(1, 6), part], src, {
    prev: null,
    next: { ...listed(1), sourceMetaId: "kitsu:10", kitsuStreamId: "kitsu:10:1" },
    nextMeta: { id: "kitsu:10", type: "series", name: "Star Hunters Part 2" },
  });
  assert.equal(got.played.url, part.path);
});

test("a next part with the same name and no known season is looked for, not taken from disk", async () => {
  const src = localPlayerSrc(file(1, 6), true, { ...listed(6), imdbSeason: 1 });
  const list = (known: object) => ({
    prev: null,
    next: {
      season: 1,
      episode: 1,
      sourceMetaId: "kitsu:10",
      kitsuStreamId: "kitsu:10:1",
      ...known,
    },
    nextMeta: { id: "kitsu:10", type: "series" as const, name: "Star Hunters" },
  });
  const files = [file(1, 1), file(1, 6), file(2, 1)].map((one) => ({ ...one, imdbId: undefined }));
  const unknown = await press("next", files, src, list({}));
  assert.equal(unknown.played, undefined);
  assert.equal(unknown.picker.length, 1);
  const known = await press("next", files, src, list({ imdbSeason: 2, imdbEpisode: 1 }));
  assert.equal(known.played.url, file(2, 1).path);
});
