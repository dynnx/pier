// An episode's card or a film's Play that answers late, when another person is here: it starts nothing.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { Meta } from "../src/lib/cinemeta.ts";
import type { PlayerSrc } from "../src/lib/view.tsx";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { TitleSources } = await import("../src/views/detail/anime-source/title-sources.tsx");
const { useLocalAwareSeriesPlay } = await import("../src/lib/local-library/use-series-play.ts");
const { titleEpisode } = await import("../src/views/detail/anime-source/title-sources.tsx");
const { useNewAnimePage } = await import("../src/lib/anime-source.ts");
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

const FILM = {
  id: "tt0111161",
  type: "movie",
  name: "The Film",
  genres: ["Family", "Animation"],
} as never as Meta;
const FILE = "https://quiet.example/film.mp4";
const ALLOWED = {
  hideContent: { anime: false, liveTv: false, manga: false, sports: false, adult: false },
  subtitlePreselect: false,
  tmdbKey: "key",
};

/** The add-on answers when the test says so. */
let waiting: (() => void)[] = [];
const answer = () => waiting.splice(0).forEach((go) => go());
let asked = 0;
let adult = true;
let rated: "G" | "R" | null = "G";
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
  // A film for everyone, so the child's own rules let it through.
  if (pathname.includes(`/find/${FILM.id}`))
    return Response.json({ movie_results: [{ id: Number(FILM.id.slice(2)) }], tv_results: [] });
  if (pathname.endsWith(`/movie/${Number(FILM.id.slice(2))}`))
    return Response.json({
      id: Number(FILM.id.slice(2)),
      title: "The Film",
      imdb_id: FILM.id,
      release_date: "1994-01-01",
      release_dates: {
        results: [
          {
            iso_3166_1: "US",
            release_dates: [{ certification: rated ?? "" }],
          },
        ],
      },
    });
  if (hostname !== "quiet.example") return Response.json({}, { status: 404 });
  if (pathname.endsWith("/manifest.json"))
    return Response.json({
      id: "quiet.example",
      name: "Quiet Name",
      version: "1.0.0",
      catalogs: [],
      types: ["movie"],
      resources: ["stream"],
      idPrefixes: ["tt"],
      behaviorHints: { adult },
    });
  if (!pathname.includes("/stream/"))
    return new Response("x".repeat(64), { headers: { "content-length": "4000000000" } });
  asked++;
  await new Promise<void>((done) => waiting.push(done));
  const filename = "The.Film.1994.1080p.WEB-DL.x264-ROW.mkv";
  return Response.json({
    streams: [
      {
        name: "Quiet 1080p",
        title: filename,
        url: FILE,
        behaviorHints: {
          filename,
          videoSize: 4e9,
        },
      },
    ],
  });
}) as typeof fetch;


const EP = { season: 1, episode: 2, name: "Two" };
const SHOW = { ...(FILM as object), type: "series" } as never as Meta;
let series = false;
let caught: ReturnType<typeof useView>;
let press2: () => Promise<void>;
/** What an episode's card holds: the page's own view, and the hook it plays with. */
function Card() {
  caught = useView();
  const play = useLocalAwareSeriesPlay();
  press2 = () => play({ meta: SHOW, episode: EP, opts: { autoPlay: true } });
  return null;
}
let view: ReturnType<typeof useView>;
let played: string[] = [];
/** The page is there only while `built`, as a page that is still loading. */
let built = true;
function Screen() {
  view = useView();
  const pages = useNewAnimePage();
  const url = view.player?.url;
  if (url && played.at(-1) !== url) played.push(url);
  return view.meta && built && pages ? (series ? <TitleSources meta={view.meta} season="1" episodes={[titleEpisode(EP, {})]}><Card /></TitleSources> : <TitleSources film meta={view.meta}><Card /></TitleSources>) : null;
}
async function begin(isAdult = false) {
  twoPeople("Pier", ALLOWED);
  adult = isAdult;
  clearAddonStreamCache();
  played = [];
  asked = 0;
  waiting = [];
  built = true;
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <Screen />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
  await open("Robin" as never);
  await installFromUrl("https://quiet.example/manifest.json");
  await wait();
  return close;
}
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const madeAChild = async () => {
  await act(async () => now.updateProfile(now.activeProfile!.id, { kid: KID } as never));
  await wait();
};
const answered = async () => {
  for (let i = 0; i < 30; i++) {
    await act(async () => answer());
    await wait(100);
  }
};
const press = () => act(async () => view.openPicker(FILM, undefined, { autoPlay: true }));
const video = (over: Partial<PlayerSrc> = {}) =>
  ({
    meta: FILM,
    url: FILE,
    title: "The Film",
    streamRef: { addonId: "quiet.example", addonName: "Quiet Name" },
    ...over,
  }) as PlayerSrc;


for (const [how, late] of [["nobody changes", false], ["another grown-up came", true]] as const)
  test(`a card's Play that answers late: ${how}`, async () => {
    series = false;
    const close = await begin();
    await act(async () => view.openMeta(FILM));
    await wait(100);
    const theirs = caught;
    if (late) await open("Alex");
    await act(async () => theirs.openPicker(FILM, undefined, { autoPlay: true }));
    await answered();
    assert.deepEqual(played, late ? [] : [FILE]);
    await close();
  });

/** The index of home servers, slow as on a full disk. */
let slow: (() => void)[] = [];
const request = (result: unknown, held = false) => {
  const r = { result, onsuccess: null as null | (() => void), onerror: null };
  const go = () => r.onsuccess?.();
  if (held) slow.push(go);
  else setTimeout(go, 0);
  return r;
};
const store = { getAll: () => request([]), index: () => store };
const servers = {
    open: (name: string) => {
      if (name !== "harbor-media-servers") throw new Error("not here");
      return request({ close() {}, transaction: () => ({ objectStore: () => store }) }, true);
    },
};
const ready = async () => {
  for (let i = 0; i < 10; i++) {
    await act(async () => slow.splice(0).forEach((go) => go()));
    await wait(20);
  }
};
for (const late of [false, true])
  test(`the real card of an episode, ${late ? "another grown-up comes before it answers" : "nobody changes"}`, async () => {
    series = true;
    slow = [];
    Object.assign(globalThis, { indexedDB: servers });
    const close = await begin();
    await act(async () => view.openMeta(SHOW));
    await wait(100);
    await act(async () => void press2());
    await wait(50);
    if (late) await open("Alex");
    await ready();
    assert.equal(document.querySelector("[data-player-stage]"), null, "never a box in the page");
    const stage = !!document.querySelector("[data-play-cover]");
    await answered();
    assert.deepEqual([stage, played], late ? [false, []] : [true, [FILE]]);
    await close();
  });
