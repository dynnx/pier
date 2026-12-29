// What somebody started is still loading when the profile changes, or is made a child's: nothing
// opens any more, and an 18+ add-on's file doesn't play on for the child (BUG 982).
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { useState } from "react";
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
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { PlayPicker } = await import("../src/views/play-picker.tsx");
const { BpStreams } = await import("../src/views/big-picture/bp-streams.tsx");
const { installFromUrl, loadInstalled } = await import("../src/lib/addon-store.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { RemoteOpenBridge } = await import("../src/lib/remote/remote-open-bridge.tsx");
const { KidPlayGate } = await import("../src/components/kid-play-gate.tsx");
const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture.tsx");
const { useEpisodeNavigation } =
  await import("../src/views/player/hooks/use-episode-navigation.ts");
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
  // The search with a window of its own; the page's search is that same one, in its place.
  animeSourceSwitch: false,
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
/** Opens the TV's page of sources, as whoever is there. */
let showTv: () => void;
function Screen({ tv }: { tv: boolean }) {
  const [on, setOn] = useState(false);
  showTv = () => setOn(true);
  view = useView();
  if (view.player && played.at(-1) !== view.player.url) played.push(view.player.url);
  if (tv && !on) return null;
  if (tv && view.player)
    return <BpStreams meta={FILM} mode="switch" onPick={() => {}} onClose={() => {}} />;
  if (tv) return <BpStreams meta={FILM} autoPlay onClose={() => {}} />;
  return view.picker ? <PlayPicker {...view.picker} /> : null;
}
/** Robin, a grown-up whose profile isn't the first, so it can be made a child's. */
async function begin(
  page: "computer" | "TV" | "none" | "gate",
  isAdult = true,
  settings: object = {},
) {
  twoPeople("Pier", { ...ALLOWED, ...settings });
  adult = isAdult;
  clearAddonStreamCache();
  played = [];
  asked = 0;
  waiting = [];
  await installFromUrl("https://quiet.example/manifest.json");
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <RemoteOpenBridge />
          {page === "gate" && <Playing />}
          {(page === "computer" || page === "TV") && <Screen tv={page === "TV"} />}
          {page === "none" && <Episodes />}
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await wait();
  return close;
}
const robin = async () => {
  await act(async () => void now.createProfile({ name: "Robin", color: "#7dd3fc" } as never));
  await act(
    async () =>
      void now.selectProfile(now.profiles.find((one) => one.name === "Robin")!.id, {
        unlocked: true,
        parent: true,
      }),
  );
  await installFromUrl("https://quiet.example/manifest.json");
  await wait();
};
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
const madeAChild = async () => {
  const id = now.profiles.find((one) => one.name === "Robin")!.id;
  await act(async () => now.updateProfile(id, { kid: KID } as never));
  await wait();
};
const start = async (page: string) => {
  if (page === "TV") await act(async () => showTv());
  else await act(async () => view.openPicker(FILM, undefined, { autoPlay: true }));
  for (let i = 0; i < 40 && !asked; i++) await wait(50);
  assert.ok(asked > 0, "the add-on is asked");
};
const answered = async () => {
  for (let i = 0; i < 30; i++) {
    // What is asked again after the change is answered as well.
    await act(async () => answer());
    await wait(100);
  }
};

for (const page of ["computer", "TV"] as const) {
  test(`a grown-up who stays: it starts by itself (${page})`, async () => {
    const close = await begin(page);
    await robin();
    await start(page);
    await answered();
    assert.deepEqual(played, [FILE]);
    await close();
  });

  for (const [how, change] of [
    ["the profile is made a child's", madeAChild],
    ["a child's profile is opened", () => open("Sam")],
    ["another grown-up's profile is opened", () => open("Alex")],
  ] as const)
    for (const isAdult of [true, false])
      test(`${how} while the ${isAdult ? "18+ " : ""}add-on is asked: nothing opens (${page})`, async () => {
        const close = await begin(page, isAdult);
        await robin();
        await start(page);
        await change();
        await answered();
        assert.deepEqual(played, []);
        await close();
      });
}

const video = (over: Partial<PlayerSrc> = {}): PlayerSrc =>
  ({
    meta: FILM,
    url: FILE,
    title: "The Film",
    streamRef: { addonId: "quiet.example", addonName: "Quiet Name" },
    ...over,
  }) as PlayerSrc;
let next: ReturnType<typeof useEpisodeNavigation>;
const SHOW = { id: "tt7", type: "series", name: "A Show" } as never;
const EPISODE = { season: 1, episode: 2, name: "Two" };
function Episodes() {
  view = useView();
  next = useEpisodeNavigation({
    src: view.player ?? video(),
    settings: { metadataSources: {} } as never,
    debrids: [],
    authKey: null,
    inRoom: false,
    isHost: false,
    sendInvite: () => {},
    claimHost: () => {},
    replacePlayerSrc: view.replacePlayerSrc,
    openPicker: view.openPicker,
  });
  return null;
}

test("an 18+ add-on's file that plays stops for the child, another one plays on", async () => {
  for (const isAdult of [true, false]) {
    const close = await begin("none", isAdult);
    await robin();
    await act(async () => view.openPlayer(video()));
    assert.equal(view.player?.url, FILE);
    await madeAChild();
    assert.equal(view.player?.url, isAdult ? undefined : FILE);
    await act(async () => view.openPlayer(video({ url: `${FILE}?2` })));
    assert.equal(view.player?.url, isAdult ? undefined : `${FILE}?2`, "nor is it opened again");
    await close();
  }
});

/** What stands around every player, on a computer and on a TV. */
function Playing() {
  view = useView();
  return view.player ? (
    <KidPlayGate meta={view.player.meta} src={view.player}>
      <b>plays</b>
    </KidPlayGate>
  ) : null;
}
for (const tv of [false, true])
  for (const [age, plays] of [
    ["G", true],
    ["R", false],
    [null, false],
  ] as const)
    test(`a profile is made a child's during a film rated ${age}: it ${plays ? "goes on" : "closes"} (${tv ? "TV" : "computer"})`, async () => {
      // Another film each time: a rating is remembered.
      const id = `tt02222${tv ? 7 : 6}${age ? "GR".indexOf(age) : 2}`;
      const before = FILM.id;
      FILM.id = id;
      rated = age;
      if (tv) enterBigPicture();
      const close = await begin("gate", false);
      await robin();
      await act(async () => view.openPlayer(video({ meta: { ...FILM } })));
      assert.ok(document.body.textContent!.includes("plays"));
      await madeAChild();
      for (let i = 0; i < 20; i++) await wait(50);
      assert.equal(view.player?.url, plays ? FILE : undefined);
      await close();
      if (tv) exitBigPicture();
      FILM.id = before;
      rated = "G";
    });

/** What the phone's page sends when somebody is chosen there while the TV plays. */
const fromPhone = async (name: string) => {
  const detail = now.profiles.find((one) => one.name === name)!.id;
  await act(
    async () => void window.dispatchEvent(new CustomEvent("harbor:remote-set-profile", { detail })),
  );
  await wait();
};

for (const docked of [false, true])
  test(`a film closes when the phone opens a child's profile${docked ? ", also from the small window" : ""}`, async () => {
    const close = await begin("none", false);
    await robin();
    await act(async () => view.openPicker(FILM));
    await act(async () => view.openPlayer(video({ pipDocked: docked } as never)));
    await fromPhone("Sam");
    assert.equal(now.activeProfile?.name, "Sam");
    assert.equal(view.player, null);
    assert.equal(view.picker, null, "nor the list it came from");
    await act(async () => view.goForward());
    assert.equal(view.player, null, "nor with Forward");
    await act(async () => view.openPlayer(video({ url: `${FILE}?sam` })));
    assert.equal(view.player?.url, `${FILE}?sam`, "the child starts what they like");
    await close();
  });

for (const isAdult of [true, false])
  test(`the TV's sources during a film: the child's ask ${isAdult ? "no 18+ add-on" : "the add-on"}`, async () => {
    const close = await begin("TV", isAdult);
    await robin();
    const film = video({ streamRef: { addonId: "other", addonName: "Other" } as never });
    await act(async () => view.openPlayer(film));
    await fromPhone("Sam");
    await installFromUrl("https://quiet.example/manifest.json");
    assert.equal(loadInstalled().length, 1);
    if (!view.player) await act(async () => view.openPlayer(film));
    await act(async () => showTv());
    await answered();
    assert.equal(view.player?.url, FILE);
    assert.equal(asked > 0, !isAdult);
    assert.equal(document.body.textContent!.includes("1080p"), !isAdult);
    await close();
  });

for (const [how, change] of [
  ["from the phone", () => fromPhone("Alex")],
  ["here", () => open("Alex")],
] as const)
  test(`a film closes for another grown-up as well, ${how}`, async () => {
    const close = await begin("none", false);
    await robin();
    await act(async () => view.openPicker(FILM));
    await act(async () => view.openPlayer(video()));
    await change();
    assert.equal(now.activeProfile?.name, "Alex");
    assert.equal(view.player, null);
    assert.equal(view.picker, null);
    await act(async () => view.goForward());
    assert.equal(view.player, null, "nor with Forward");
    await act(async () => view.openPlayer(video()));
    assert.equal(view.player?.url, FILE, "they start what they like");
    await close();
  });

const edited = (change: object) => () =>
  act(async () => now.updateProfile(now.activeProfile!.id, change as never));
for (const [how, change] of [
  ["the same profile is opened again", () => open("Robin" as never)],
  ["the phone opens the same profile again", () => fromPhone("Robin")],
  ["the open profile gets another name", edited({ name: "Robyn" })],
  ["the open profile gets another color", edited({ color: "#f472b6" })],
  ["the open profile uses another's account", edited({ shareStremioWith: "alex" })],
  [
    "another profile is added",
    () => act(async () => void now.createProfile({ name: "Kim", color: "#7dd3fc" } as never)),
  ],
] as const)
  test(`a film plays on when ${how}`, async () => {
    const close = await begin("none", false);
    await robin();
    await act(async () => view.openPlayer(video()));
    await change();
    await wait();
    assert.equal(view.player?.url, FILE);
    await close();
  });

for (const [how, change] of [
  ["made a child's", madeAChild],
  ["switched", () => open("Sam")],
] as const)
  test(`a next episode, a source switch and a late start of the person before: dropped (${how})`, async () => {
    const close = await begin("none", false);
    await robin();
    await act(async () =>
      view.openPlayer(video({ meta: SHOW, episode: { season: 1, episode: 1 } as never })),
    );
    const theirs = view;
    const jump = next.goToEpisode;
    await change();
    // The function of the person before, as "is it on the disk" is answered after the change.
    jump(EPISODE);
    await wait(100);
    assert.equal(view.picker, null, "no search for the next episode");
    await act(async () => theirs.openPicker(FILM, undefined, { autoPlay: true }));
    await act(async () => theirs.replacePlayerSrc(video({ url: `${FILE}?swapped` })));
    await act(async () => theirs.openPlayer(video({ url: `${FILE}?late` })));
    assert.equal(view.picker, null);
    assert.equal(view.player?.url, how === "switched" ? undefined : FILE);
    // The one who is here now starts what they like.
    await act(async () => view.openPlayer(video({ url: `${FILE}?mine` })));
    assert.equal(view.player?.url, `${FILE}?mine`);
    await close();
  });

test("the same person's sign-in or a renamed profile drops nothing", async () => {
  const close = await begin("none", false);
  await robin();
  const theirs = view;
  await act(async () =>
    now.updateProfile(now.profiles.find((one) => one.name === "Robin")!.id, { name: "Robyn" }),
  );
  await act(async () => window.dispatchEvent(new Event("harbor:settings-changed")));
  await act(async () => theirs.openPlayer(video()));
  assert.equal(view.player?.url, FILE);
  await close();
});

test("a child's profile of Nuvio", async () => {
  const close = await begin("none");
  await close();
  twoPeople("Nuvio", ALLOWED);
  const again = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Episodes />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await wait();
  const theirs = view;
  await open("Sam");
  await act(async () => theirs.openPlayer(video()));
  assert.equal(view.player, null);
  await again();
});
