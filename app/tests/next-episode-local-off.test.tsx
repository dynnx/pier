// "Local library" switched off under "Where titles play from": the next episode leaves the files on
// this device alone, also one that was downloaded ahead. Whoever watches a file goes on to the next.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, chosen, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const own = { metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } } };
const invoke = async (name: string) =>
  /exists|stat/.test(name) ? true : /size/.test(name) ? 5000 : null;
Object.assign(window, { __TAURI_INTERNALS__: { ...own, transformCallback: () => 1, invoke } });

const show = { id: "tt7000001", type: "series", name: "The Show", releaseInfo: "2020" };
localStorage.setItem(
  "harbor.downloads.v1",
  JSON.stringify([
    {
      ...{ id: "d2", metaId: show.id, title: "The Show", season: 1, episode: 2 },
      ...{ path: "/dl/s1e2.mkv", status: "done", startedAt: 1 },
    },
  ]),
);
const { useEpisodeNavigation } = await import("../src/views/player/hooks/use-episode-navigation");
const { skipsLocalAfter } = await import("../src/lib/streams/source-kinds");
const { resolveCompatibleCastUrl } = await import("../src/views/player/cast-resolve");
const { setPickerCache } = await import("../src/lib/picker-cache");
after(() => setTimeout(() => process.exit(), 100));

const online = "https://films.example/e1.mkv";
const cases: [string[], string, string][] = [
  [[], online, "/dl/s1e2.mkv"],
  [["local"], online, "picker"],
  [["local"], "/films/s1e1.mkv", "/dl/s1e2.mkv"],
];
for (const [off, url, expected] of cases)
  test(`next episode after ${url}, off: ${off.join() || "nothing"}`, async () => {
    twoPeople("Pier", { animeSourcesOff: off as never });
    const went: string[] = [];
    let next = async (): Promise<void> => {};
    const src = { meta: show, url, title: "The Show", episode: { season: 1, episode: 1 } };
    const calls = {
      replacePlayerSrc: (to: { url: string }) => went.push(to.url),
      openPicker: () => went.push("picker"),
    };
    function Watching() {
      const { goToEpisode } = useEpisodeNavigation({
        ...{ src, settings: chosen.settings, debrids: [], authKey: null, inRoom: false },
        ...{ isHost: false, sendInvite() {}, claimHost() {}, ...calls },
      } as never);
      next = async () => goToEpisode({ season: 1, episode: 2 });
      return null;
    }
    const close = await mount(<Watching />);
    await wait();
    await act(() => next());
    await wait(100);
    await close();
    assert.deepEqual(went, [expected]);
  });

test("the switch counts for whoever streams, not for whoever watches a file", () => {
  const off = { animeSourcesOff: ["local" as const] };
  assert.equal(skipsLocalAfter(online, off), true);
  assert.equal(skipsLocalAfter("/films/s1e1.mkv", off), false);
  assert.equal(skipsLocalAfter(online, {}), false);
});

test("a television that can't play it gets no source of a kind that is off", async () => {
  const film = { id: "tt7000002", type: "movie", name: "The Film" };
  const other = {
    ...{ name: "[RD+] Example", title: "The.Film.2020.1080p.x264.AAC.mp4", resolution: "1080p" },
    ...{ url: "https://debrid.example/film.mp4", addonId: "a", cached: { rd: true } },
  };
  const found = { picker: { all: [other] }, rejected: [], debridErrors: [], addonErrors: [] };
  setPickerCache(film as never, undefined, found as never, "x");
  const src = {
    url: "https://films.example/film.mkv",
    meta: film,
    title: "The.Film.DV.TrueHD.AV1",
  };
  const cast = (off: string[]) =>
    resolveCompatibleCastUrl(
      src as never,
      { kind: "chromecast", model: "Chromecast", name: "TV" } as never,
      [],
      { width: 3840, height: 2160 },
      true,
      off,
    );
  assert.equal((await cast([])).kind, "swapped");
  assert.notEqual((await cast(["torrents"])).kind, "swapped");
});
