// A title plays, or is about to, IN its page while the profile changes or is made a child's: it ends
// as it does in the full player.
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


let view: ReturnType<typeof useView>;
let played: string[] = [];
/** The page is there only while `built`, as a page that is still loading. */
let built = true;
function Screen() {
  view = useView();
  const pages = useNewAnimePage();
  const url = view.player?.url;
  if (url && played.at(-1) !== url) played.push(url);
  return view.meta && built && pages ? <TitleSources film meta={view.meta} /> : null;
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

test("somebody who stays: it plays over the page", async () => {
  const close = await begin();
  await press();
  await answered();
  assert.deepEqual(played, [FILE]);
  assert.equal(view.player?.pageDocked, false, "over the page, never in it");
  await close();
});

const CHANGES = [
  ["the profile is made a child's", madeAChild],
  ["a child's profile is opened", () => open("Sam")],
  ["another grown-up's profile is opened", () => open("Alex")],
] as const;
for (const [how, change] of CHANGES) {
  test(`${how} while the page looks for a source: nothing starts`, async () => {
    const close = await begin();
    await press();
    for (let i = 0; i < 40 && !asked; i++) await wait(50);
    assert.ok(asked > 0, "the add-on is asked");
    await change();
    await answered();
    assert.deepEqual(played, []);
    assert.equal(document.querySelector("[data-player-stage]"), null, "no empty player stays");
    await close();
  });

  test(`${how} before the page is there: it starts nothing later`, async () => {
    const close = await begin();
    built = false;
    await press();
    await change();
    built = true;
    if (now.activeProfile?.kid) await open("Alex");
    await act(async () => view.openMeta({ ...FILM, id: "tt5", name: "Another" } as never));
    await act(async () => view.goBack());
    await answered();
    assert.equal(view.meta?.id, FILM.id);
    assert.deepEqual(played, []);
    await close();
  });
}

for (const pageDocked of [true, false])
  for (const [how, change] of CHANGES.slice(1))
    test(`${how} while it plays ${pageDocked ? "asked for in the page, as older code does" : "over it"}: it closes`, async () => {
      const close = await begin();
      await act(async () => view.openMeta(FILM));
      await act(async () => view.openPlayer(video({ pageDocked })));
      assert.equal(view.player?.url, FILE);
      await change();
      assert.equal(view.player, null);
      await act(async () => view.goForward());
      assert.equal(view.player, null, "nor with Forward");
      await close();
    });

for (const isAdult of [true, false])
  test(`made a child's while ${isAdult ? "an 18+ add-on's file" : "a film"} plays in the page: ${isAdult ? "it closes" : "it goes on in the full player"}`, async () => {
    const close = await begin(isAdult);
    await act(async () => view.openMeta(FILM));
    await act(async () => view.openPlayer(video({ pageDocked: true })));
    await madeAChild();
    assert.equal(view.player?.url, isAdult ? undefined : FILE);
    // A child's page has no place for a player, so it can't be left without one.
    if (!isAdult) assert.equal(view.player?.pageDocked, undefined);
    await close();
  });

test("Play from a given moment starts there, also in the page", async () => {
  const close = await begin();
  await act(async () => view.openPicker(FILM, undefined, { autoPlay: true, startAtMs: 95500 }));
  await answered();
  assert.equal(view.player?.pageDocked, false, "over the page, never in it");
  assert.equal(view.player?.startPositionMs, 95500);
  assert.equal(view.player?.startAsked, true);
  await close();
});
