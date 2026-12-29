// BUG 607: a file carries the show's own numbers, an anime list counts each season from 1. What
// the player keeps, goes on to and marks has to be counted one way.
import assert from "node:assert/strict";
import test from "node:test";
import type { LocalEntry } from "../src/lib/local-library.ts";
import type { PlayEpisode, PlayerSrc } from "../src/lib/view.tsx";
import { act, mount, twoPeople } from "./helpers/two-people.tsx";

const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { localPlayerSrc } = await import("../src/lib/local-library/player-src.ts");
const { mediaServerPlayerSrc } = await import("../src/lib/media-server/playback.ts");
const { readResumeMs } = await import("../src/lib/resume.ts");
const { useResumeAutosave } = await import("../src/views/player/hooks/use-resume-autosave.ts");

const file = (season: number, episode: number, episodeEnd?: number): LocalEntry => ({
  id: "f",
  path: "/shows/f.mkv",
  filename: "Star Hunters.mkv",
  title: "Star Hunters",
  year: 2020,
  type: "show",
  season,
  episode,
  episodeEnd,
  imdbId: "tt7",
  addedAt: 1,
});
const onServer = (season: number, episode: number, episodeEnd: number, chosen: PlayEpisode) =>
  mediaServerPlayerSrc({
    meta: { id: "kitsu:9", type: "series", name: "Star Hunters" },
    imdbId: "tt7",
    episode: chosen,
    connection: { id: "c", provider: "plex", name: "P" },
    item: { id: "i", versions: [], identity: { imdbId: "tt7", season, episode, episodeEnd } },
    playback: { url: "u", versionId: "v", direct: true },
  } as unknown as Parameters<typeof mediaServerPlayerSrc>[0]);
/** Episode 1 of the second part of season 2, which the show counts as 2x13. */
const first: PlayEpisode = {
  season: 1,
  episode: 1,
  imdbSeason: 2,
  imdbEpisode: 13,
  kitsuStreamId: "kitsu:9:1",
  sourceMetaId: "kitsu:9",
};
const second = { ...first, episode: 2, imdbEpisode: 14, kitsuStreamId: "kitsu:9:2" };
const span = (season: number, episode: number, episodeEnd: number) => ({
  episodeEnd,
  episodeSpan: { season, episode, episodeEnd },
});
const counted = ({ episodeEnd, episodeSpan }: PlayerSrc) => ({ episodeEnd, episodeSpan });

test("a file on disk goes along with the show's own numbers of the episode", () => {
  const { episode } = localPlayerSrc(file(2, 13), true, first);
  assert.deepEqual(episode, { ...first, imdbId: "tt7" });
  const plain = localPlayerSrc(file(2, 5), false, { season: 2, episode: 5 });
  assert.deepEqual(plain.episode, { season: 2, episode: 5, imdbId: "tt7" });
});

test("a file of a later part ends where the list says", () => {
  assert.deepEqual(counted(localPlayerSrc(file(2, 13), true, first)), span(1, 1, 1));
  assert.deepEqual(counted(localPlayerSrc(file(2, 13, 14), true, first)), span(1, 1, 2));
  assert.deepEqual(counted(localPlayerSrc(file(2, 13, 14), true, second)), span(1, 1, 2));
  assert.deepEqual(counted(onServer(2, 13, 14, first)), span(1, 1, 2));
  assert.deepEqual(counted(onServer(2, 13, 14, second)), span(1, 1, 2));
});

test("a file of an ordinary show counts as before", () => {
  const plain = { season: 1, episode: 6 };
  assert.deepEqual(counted(localPlayerSrc(file(1, 5, 6))), span(1, 5, 6));
  assert.deepEqual(counted(localPlayerSrc(file(1, 5, 6), false, plain)), span(1, 5, 6));
  assert.deepEqual(counted(onServer(1, 5, 6, plain)), span(1, 5, 6));
});

test("the place in a double file is kept for its own two episodes", async () => {
  twoPeople("Pier");
  for (const src of [
    onServer(2, 13, 14, first),
    localPlayerSrc(file(2, 13, 14), true, first),
  ] as PlayerSrc[]) {
    let show: (seconds: number) => Promise<void>;
    const { useState } = await import("react");
    function Player() {
      const [snap, setSnap] = useState({ ...emptySnapshot, status: "loading" as string });
      show = (positionSec) =>
        act(async () => {
          setSnap({ ...emptySnapshot, status: "playing", positionSec, durationSec: 3600 });
          setPlaybackClock(positionSec, positionSec);
        });
      const { season, episode } = src.episode!;
      const rest = { season, episode, resolvedImdbId: "tt7", resolvedImdbVerified: true };
      useResumeAutosave({ src, snap, ...rest } as any);
      return null;
    }
    const close = await mount(<Player />);
    await show!(890);
    await show!(900);
    await close();
    const kept = [1, 2, 3, 13, 14].filter((one) => readResumeMs(src.meta.id, 1, one));
    assert.deepEqual(kept, [1, 2], src.meta.id);
  }
});
