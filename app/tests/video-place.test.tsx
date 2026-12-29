// "Where the video opens": over everything as always, and in the page only for whoever chose it.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { useState, type ReactNode } from "react";
import { act, chosen, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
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
const { PlayWaits } = await import("../src/views/detail/anime-source/play-waits.tsx");
const { titleEpisode } = await import("../src/views/detail/anime-source/title-sources.tsx");
const { useNewAnimePage, usePlayerSlot } = await import("../src/lib/anime-source.ts");
const { useTwoPlaces } = await import("../src/views/player/hooks/use-two-places.ts");
const { parseStoredSettings } = await import("../src/lib/settings/load.ts");
const { videoPlace } = await import("../src/lib/player/watch-place.ts");
const { windowIsSmall } = await import("../src/lib/window-fullscreen-loan.ts");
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
const EPISODES = [1, 2, 3].map((episode) => ({ season: 1, episode, name: `Part ${episode}` }));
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
let extra: ReactNode = null;
let view: ReturnType<typeof useView>;
let played: string[] = [];
/** The page is there only while `built`, as a page that is still loading. */
let built = true;
let nothingToPlayFrom = false;
function Screen() {
  view = useView();
  const pages = useNewAnimePage();
  const url = view.player?.url;
  if (url && played.at(-1) !== url) played.push(url);
  if (view.meta && nothingToPlayFrom) return <PlayWaits meta={view.meta} ready />;
  return view.meta && built && pages ? (
    series ? (
      <TitleSources
        meta={view.meta}
        season="1"
        episodes={EPISODES.map((e) => ({
          ...titleEpisode(e, {}),
          filler: e.episode === 1,
          fillerMixed: e.episode === 3,
        }))}
      >
        <Card />
      </TitleSources>
    ) : (
      <TitleSources film meta={view.meta}>
        <Card />
      </TitleSources>
    )
  ) : null;
}
async function begin(stored: object = {}, isAdult = false) {
  twoPeople("Pier", { ...ALLOWED, ...stored });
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
          {extra}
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
const answered = async () => {
  for (let i = 0; i < 30; i++) {
    await act(async () => answer());
    await wait(100);
  }
};
const pressEpisode = (episode = EP) =>
  act(async () => view.openPicker(SHOW, episode, { autoPlay: true }));
const video = (over: Partial<PlayerSrc> = {}) =>
  ({
    meta: FILM,
    url: FILE,
    title: "The Film",
    streamRef: { addonId: "quiet.example", addonName: "Quiet Name" },
    ...over,
  }) as PlayerSrc;

const stage = () => document.querySelector("[data-player-stage]");
const place = () => view.player?.pageDocked;

// What the versions before kept; 1.6.0 had no such choice, the ones after it had "page" as the start.
for (const [version, stored] of [
  ["1.6.0", {}],
  ["1060406", { playOpens: "page" }],
  ["1060415", { playOpens: "page" }],
  ["an old backup, or an older Pier that syncs", { playOpens: "page", videoPlace: undefined }],
  ["something unreadable", { videoPlace: "aside" }],
] as const)
  test(`after ${version} an episode opens over everything`, async () => {
    const read = parseStoredSettings(JSON.stringify({ ...ALLOWED, ...stored })).settings;
    assert.equal(videoPlace(read.videoPlace), "fullscreen");
    series = true;
    const close = await begin(stored);
    assert.equal(view.episodesInPage, false);
    await pressEpisode();
    assert.equal(stage(), null);
    assert.ok(document.querySelector("[data-play-cover]"));
    await answered();
    assert.deepEqual([played, place()], [[FILE], false]);
    assert.equal(stage(), null, "never a box in the page");
    assert.equal(document.querySelector("[data-open]"), null, "the page is as it was");
    await close();
  });

test("whoever chose the page has an episode there, with the others and their filler marks beside it", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  assert.ok(stage(), "its place is there while it is looked for");
  assert.equal(document.querySelector("[data-play-cover]"), null);
  await answered();
  assert.deepEqual([played, place()], [[FILE], true]);
  const list = document.querySelector('[data-list-place="beside"]')!;
  assert.equal(list.querySelectorAll("[data-filler-badge]").length, 2);
  assert.deepEqual(
    [...list.querySelectorAll("[data-filler-dot]")].map((d) => d.getAttribute("data-filler-dot")),
    ["filler", "mixed"],
  );
  await close();
});

test("a film is over everything, whatever was chosen", async () => {
  series = false;
  const close = await begin({ videoPlace: "page" });
  await act(async () => view.openPicker(FILM, undefined, { autoPlay: true }));
  assert.equal(stage(), null);
  await answered();
  assert.deepEqual([played, place(), stage()], [[FILE], false, null]);
  await close();
});

test("a link that is known already goes to the page too", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await act(async () => view.openPlayer(video({ meta: SHOW, episode: EP })));
  await wait(50);
  assert.equal(place(), true);
  assert.ok(stage());
  await close();
});

test("made large, the next episode is large too, and in the page it stays in the page", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  await answered();
  for (const [large, episode] of [
    [true, 3],
    [false, 1],
  ] as const) {
    await act(async () => view.replacePlayerSrc({ ...view.player!, pageDocked: !large }));
    assert.equal(place(), !large);
    assert.ok(stage(), "its place waits for it");
    const { playHere } = await import("../src/lib/anime-source.ts");
    await act(
      async () => void playHere({ meta: SHOW, episode: EPISODES[episode - 1], autoPlay: true }),
    );
    await answered();
    assert.deepEqual([view.player?.episode?.episode, place()], [episode, !large]);
  }
  await close();
});

test("changing the choice while an episode is in its page puts it over everything", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  await answered();
  assert.equal(place(), true);
  await act(async () => chosen.update({ videoPlace: "fullscreen" }));
  await wait(50);
  assert.deepEqual([place(), stage()], [false, null]);
  await close();
});

let hook: ReturnType<typeof useTwoPlaces>;
/** The player's part, with the window as the test says. */
function Player({ whole, small }: { whole: boolean; small: boolean }) {
  const { player, replacePlayerSrc } = useView();
  hook = useTwoPlaces({
    src: player ?? video(),
    replacePlayerSrc,
    slot: usePlayerSlot(),
    fullscreen: whole,
    small,
  });
  return null;
}
let win: (next: { whole?: boolean; small?: boolean }) => void;
function Window() {
  const [now, set] = useState({ whole: false, small: false });
  win = (next) => set((old) => ({ ...old, ...next }));
  return <Player {...now} />;
}
const withWindow = async (stored: object) => {
  series = true;
  extra = <Window />;
  const close = await begin(stored);
  await pressEpisode();
  await answered();
  return async () => {
    extra = null;
    await close();
  };
};

test("full screen and back: the button, Escape, and the system ending it", async () => {
  const close = await withWindow({ videoPlace: "page" });
  const go = (f: () => void) => act(async () => f());
  assert.equal(hook.toPage, undefined, "in the page Escape closes the video");
  await go(() => assert.equal(hook.changePlace(), true));
  assert.equal(place(), false);
  await go(() => win({ whole: true }));
  await go(() => assert.equal(hook.changePlace(), true));
  assert.equal(place(), true, "the button again");
  await go(() => win({ whole: false }));
  await go(() => void hook.changePlace());
  await go(() => win({ whole: true }));
  await go(() => hook.toPage!());
  assert.equal(place(), true, "Escape");
  await go(() => win({ whole: false }));
  await go(() => void hook.changePlace());
  await go(() => win({ whole: true }));
  await go(() => win({ whole: false }));
  assert.equal(place(), true, "the green button of the Mac");
  await close();
});

test("picture in picture from the page is only the video, and the page has it back after", async () => {
  const close = await withWindow({ videoPlace: "page" });
  await act(async () => win({ small: true }));
  assert.equal(place(), false);
  assert.equal(hook.toPage, undefined, "the small window is not left by Escape to a page");
  await act(async () => win({ small: false }));
  assert.equal(place(), true);
  await close();
});

test("as Pier starts, none of this is there: full screen is as it was", async () => {
  const close = await withWindow({});
  assert.deepEqual([place(), hook.toPage, hook.changePlace()], [false, undefined, false]);
  for (const small of [true, false]) await act(async () => win({ small }));
  await act(async () => win({ whole: true }));
  await act(async () => win({ whole: false }));
  assert.equal(place(), false);
  assert.equal(windowIsSmall(), false);
  await close();
});

test("in the page F and Escape reach the player from anywhere, the keys of the page do not", async () => {
  const { isPlayerHotkeyTarget } = await import("../src/lib/hotkeys.ts");
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = `<div data-harbor-player data-in-page></div><input><button aria-haspopup="menu" aria-expanded="false">Server</button>`;
  const [player, input, button] = box.children;
  const reaches = (key: string, at: Element) => {
    let is = false;
    const hear = (e: Event) => (is = isPlayerHotkeyTarget(e as KeyboardEvent));
    window.addEventListener("keydown", hear, { once: true });
    at.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, composed: true }));
    return is;
  };
  for (const key of ["f", "Escape"]) {
    assert.equal(reaches(key, document.body), true, key);
    assert.equal(reaches(key, button), true, key);
    assert.equal(reaches(key, input), false, `${key} while typing`);
  }
  for (const key of [" ", "ArrowDown", "Enter", "End"]) {
    assert.equal(reaches(key, document.body), false, key);
    assert.equal(reaches(key, player), true, key);
  }
  button.setAttribute("aria-expanded", "true");
  assert.equal(reaches("Escape", document.body), false, "it closes the open menu first");
  box.remove();
});

test("the menu keeps its room for the window buttons when the bar of the loading screen leaves", async () => {
  const { markRoot } = await import("../src/chrome/studio/root-mark.ts");
  const page = markRoot("macDots");
  markRoot("macDots")();
  assert.equal(document.documentElement.dataset.macDots, "");
  page();
  assert.equal(document.documentElement.dataset.macDots, undefined);
});

test("a title whose page has no episodes to play from plays over everything, and nobody waits forever", async () => {
  series = true;
  nothingToPlayFrom = true;
  const close = await begin({ videoPlace: "page" });
  await act(async () => view.openPlayer(video({ meta: SHOW, episode: EP })));
  assert.equal(view.player, null, "it waits for the page first");
  await wait(2800);
  assert.deepEqual([played, place()], [[FILE], false]);
  nothingToPlayFrom = false;
  await close();
});

test("what plays in a small window of its own takes no place in the page of another title", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  await answered();
  await act(async () => view.replacePlayerSrc({ ...view.player!, pageDocked: false }));
  await act(async () => view.setPipDocked(true));
  await act(async () => view.openMeta({ ...SHOW, id: "tt0000042", name: "Another" }));
  assert.equal(view.meta?.id, "tt0000042");
  assert.ok(view.player, "it goes on");
  assert.equal(stage(), null);
  await act(async () => view.setPipDocked(false));
  assert.equal(stage(), null, "and it does not move in when its window is closed");
  await close();
});

test("back from a small window of its own over its own page, the place is there again", async () => {
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  await answered();
  await act(async () => view.replacePlayerSrc({ ...view.player!, pageDocked: false }));
  await act(async () => view.setPipDocked(true));
  assert.equal(stage(), null);
  await act(async () => view.setPipDocked(false));
  assert.ok(stage());
  await close();
});

test("a search that gave up on its page and finds something then plays it over everything", async () => {
  series = true;
  nothingToPlayFrom = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  await wait(2800);
  assert.ok(view.picker, "it is looked for without the page");
  await act(async () => view.openPlayer(video({ meta: SHOW, episode: EP })));
  await wait(2800);
  assert.deepEqual([played, place()], [[FILE], false]);
  nothingToPlayFrom = false;
  await close();
});

test("going back while it is still looked for in the page leaves the page there", async () => {
  const { consumeBack } = await import("../src/lib/back-intercept.ts");
  series = true;
  const close = await begin({ videoPlace: "page" });
  await pressEpisode();
  assert.ok(stage());
  let used = false;
  await act(async () => void (used = consumeBack()));
  assert.equal(used, true);
  assert.equal(stage(), null);
  assert.equal(view.meta?.id, SHOW.id);
  await close();
});
