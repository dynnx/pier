// A film plays when another profile is opened. What still goes to a tracker for it, now or later, never
// goes out with the next one's account, and the one who watched loses nothing (BUG 988).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { useState } from "react";
import { act, mount, now, twoPeople, wait } from "./helpers/two-people.tsx";
import type { PlayerSrc } from "../src/lib/view.tsx";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";

// Vite hands the player a stylesheet as text and finds a name with a dot in it.
registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
twoPeople("Pier");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { TrackerProfileBridge } = await import("../src/lib/tracker-profile-bridge.tsx");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { PublicMetaDbProvider } = await import("../src/lib/publicmetadb/provider.tsx");
const { useTraktScrobble } = await import("../src/lib/trakt/scrobble-hook.ts");
const { useSimklScrobble } = await import("../src/lib/simkl/scrobble-hook.ts");
const { usePublicMetaDbScrobble } = await import("../src/lib/publicmetadb/scrobble-hook.ts");
const { syncAnimeProgress, markAnimeWatching } = await import("../src/lib/anilist/sync.ts");
const { syncMalProgress, markMalWatching } = await import("../src/lib/mal/sync.ts");
const trakt = await import("../src/lib/trakt/session.ts");
const simkl = await import("../src/lib/simkl/session.ts");
const pmdb = await import("../src/lib/publicmetadb/session.ts");
const anilist = await import("../src/lib/anilist/session.ts");
const mal = await import("../src/lib/mal/session.ts");
after(() => setTimeout(() => process.exit(), 100));

type Sent = { site: string; path: string; who: string; body: string };
let count = 0;
let sent: Sent[] = [];
/** What of a site is answered only later. */
let held: { what: string; go: Promise<void> } | null = null;
/** PublicMetaDB already keeps a place of this film. */
let conflict = false;
globalThis.fetch = window.fetch = (async (input: unknown, init: RequestInit = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
  const site = ["trakt", "simkl", "publicmetadb", "anilist", "myanimelist"].find((one) =>
    url.href.includes(one),
  );
  if (!site) return Response.json({}, { status: 404 });
  const who = (new Headers(init.headers).get("authorization") ?? "nobody").replace("Bearer ", "");
  const body = String(init.body ?? "");
  const path = `${init.method ?? "GET"} ${url.pathname}`;
  sent.push({ site, path, who, body });
  if (`${site} ${path}`.startsWith(held?.what ?? "-")) await held!.go;
  if (site === "anilist")
    return Response.json({
      data: body.includes("SaveMediaListEntry")
        ? { SaveMediaListEntry: { id: 1, progress: 3, status: "CURRENT" } }
        : { Media: { id: 7, episodes: 12, status: "FINISHED", mediaListEntry: null } },
    });
  if (site === "myanimelist") return Response.json({ num_episodes: 12, my_list_status: null });
  if (site === "trakt") return Response.json({ action: "pause" });
  if (site === "simkl") return Response.json({ action: "pause", movies: [], shows: [], anime: [] });
  const tmdb_id = Number(url.searchParams.get("id_value")?.slice(2) ?? count - 1);
  if (path.includes("lookup"))
    return Response.json({ tmdb_id: tmdb_id % 100, media_type: "movie" });
  if (conflict && path.startsWith("POST /api/external/resume"))
    return Response.json({}, { status: 409 });
  const place = { id: "one", tmdb_id, media_type: "movie", season: 0, episode: 0, updated: "2020" };
  const items = conflict && path.startsWith("GET /api/external/resume") ? [place] : [];
  return Response.json({ items, totalPages: 1, action: "saved", success: true });
}) as typeof fetch;

let view: ReturnType<typeof useView>;
let plays: (seconds: number, status?: PlayerSnapshot["status"]) => Promise<void>;
function Player({ src }: { src: PlayerSrc }) {
  const [snap, setSnap] = useState<PlayerSnapshot>({ ...emptySnapshot, status: "loading" });
  useTraktScrobble({ src, snap });
  useSimklScrobble({ src, snap });
  usePublicMetaDbScrobble({ src, snap });
  plays = async (positionSec, status = "playing") => {
    await act(async () => setPlaybackClock(positionSec, positionSec));
    await act(async () => setSnap({ ...emptySnapshot, status, durationSec: 3600, positionSec }));
    await wait();
  };
  return null;
}
function Screen() {
  view = useView();
  return view.player ? <Player src={view.player} /> : null;
}

const open = async (id: string) => {
  await act(async () => void now.selectProfile(id, { unlocked: true, parent: true }));
  for (let i = 0; i < 5; i++) await wait(30);
  assert.equal(now.activeProfile?.id, id);
};
/** Robin's profile is open. Everybody in `connected` has signed in, saved by the app itself. */
async function start(connected: string[], nextIsChild: boolean) {
  sent = [];
  held = null;
  conflict = false;
  setPlaybackClock(0, 0);
  twoPeople("Pier", {
    animeSourceSwitch: false,
    tmdbKey: "",
    simklScrobbleEnabled: true,
    publicmetadbScrobbleEnabled: true,
    subtitlePreselect: false,
  });
  const [alex, sam] = JSON.parse(localStorage.getItem(PROFILES_KEY)!).profiles;
  if (!nextIsChild) sam.kid = null;
  const profiles = [alex, sam, { ...alex, id: "robin", name: "Robin", isPrimary: false }];
  const all = [trakt, simkl, pmdb, anilist, mal];
  for (const id of [...connected, "robin"]) {
    localStorage.setItem(PROFILES_KEY, JSON.stringify({ profiles, activeId: id }));
    for (const one of all) one.resetForProfile();
    const seconds = Math.floor(Date.now() / 1000);
    const expiresAt = Date.now() + 1e9;
    const tokens = { accessToken: id, refreshToken: `r-${id}` };
    pmdb.setSession({ apiKey: id, username: id, validatedAt: Date.now() });
    anilist.setSession({ ...tokens, createdAt: 1, expiresAt, userId: 1, userName: id } as never);
    mal.setSession({ ...tokens, createdAt: 1, expiresAt, userName: id } as never);
    trakt.setSession({ ...tokens, createdAt: seconds, expiresIn: 1e6, username: id });
    simkl.setSession({ accessToken: id, username: id });
  }
  const done = await mount(
    <AuthProvider>
      <TraktProvider>
        <SimklProvider>
          <PublicMetaDbProvider>
            <TogetherProvider>
              <ViewProvider>
                <SettingsProfileBridge />
                <TrackerProfileBridge />
                <Screen />
              </ViewProvider>
            </TogetherProvider>
          </PublicMetaDbProvider>
        </SimklProvider>
      </TraktProvider>
    </AuthProvider>,
  );
  await wait(100);
  sent = [];
  return done;
}
const film = (id: string) => ({
  meta: { id, type: "movie", name: "The Film" },
  url: "https://quiet.example/film.mp4",
  title: "The Film",
});
const names = (site: string) => [
  ...new Set(sent.flatMap((one) => (one.site === site ? [one.who] : []))),
];
/** What was written about the film; PublicMetaDB calls it by another number. */
const about = (site: string, id: string) =>
  sent.filter(
    (one) =>
      one.site === site &&
      (one.body.includes(id) || one.body.includes(`"tmdb_id":${Number(id.slice(2)) % 100},`)),
  );
const waiting = (who: string) =>
  localStorage.getItem(`harbor.publicmetadb.pendingresume.v1.${who}`) ?? "";

for (const child of [false, true])
  for (const at of [900, 3550])
    for (const connected of [["sam"], []])
      test(`a film at ${at} of 3600 s closes behind a switch to a ${child ? "child" : "grown-up"} ${connected.length ? "with" : "without"} trackers`, async () => {
        const id = `tt04444${String(count++).padStart(2, "0")}`;
        const done = await start(connected, child);
        try {
          await act(async () => view.openPlayer(film(id) as never));
          await plays(600);
          await plays(at);
          // Simkl takes one message a second.
          for (let i = 0; i < 30 && !about("simkl", id).length; i++) await wait(100);
          assert.ok(about("trakt", id).length && about("simkl", id).length, "nothing was sent");
          await open("sam");
          assert.equal(view.player, null);
          await wait(2500);
          for (const site of ["trakt", "simkl"]) assert.deepEqual(names(site), ["robin"]);
          assert.deepEqual(about("publicmetadb", id), [], "Robin's place went out with Sam's key");
          await open("robin");
          await wait(200);
          const places = about("publicmetadb", id);
          assert.ok(places.length, "Robin's place is lost");
          assert.deepEqual([...new Set(places.map((one) => one.who))], ["robin"]);
          const path = at > 3000 ? "POST /api/external/watched" : "POST /api/external/resume";
          assert.ok(places.some((one) => one.path === path));
          if (at === 900) assert.match(places[0].body, /"position_ms":900000/);
        } finally {
          await done();
        }
      });

test("a place that has to be saved again after a switch isn't saved in the next one's account", async () => {
  const id = `tt04444${String(count++).padStart(2, "0")}`;
  const done = await start(["sam"], false);
  try {
    await act(async () => view.openPlayer(film(id) as never));
    await plays(600);
    conflict = true;
    let go = () => {};
    const what = "publicmetadb DELETE";
    held = { what, go: new Promise((resolve) => (go = resolve)) };
    await plays(900, "paused");
    for (let i = 0; i < 30 && !sent.some((one) => one.path.startsWith("DELETE")); i++)
      await wait(100);
    assert.ok(
      sent.some((one) => one.path.startsWith("DELETE")),
      "the old place isn't replaced",
    );
    await open("sam");
    go();
    await wait(500);
    assert.ok(about("publicmetadb", id).every((one) => one.who === "robin"));
    assert.match(waiting("robin"), new RegExp(id));
  } finally {
    await done();
  }
});

test("the film of somebody whose profile was deleted goes to nobody and leaves nothing behind", async () => {
  const id = `tt04444${String(count++).padStart(2, "0")}`;
  const done = await start(["alex", "sam"], false);
  try {
    await act(async () => view.openPlayer(film(id) as never));
    await plays(900);
    const replaceWith = readLocalRoster().filter((one) => one.id !== "robin");
    await act(
      async () => void applyRoster({ replaceWith, dropLocalIds: ["robin"], syncIdByLocalId: {} }),
    );
    await wait(500);
    assert.notEqual(now.activeProfile?.id, "robin");
    assert.equal(view.player, null);
    assert.deepEqual(about("publicmetadb", id), []);
    for (const who of ["alex", "sam", "robin"]) assert.doesNotMatch(waiting(who), new RegExp(id));
  } finally {
    await done();
  }
});

for (const [site, send] of [
  ["anilist", () => syncAnimeProgress("anilist:7", 3, "Show")],
  ["anilist", () => markAnimeWatching("anilist:7", "Show")],
  ["myanimelist", () => syncMalProgress("mal:7", 3, "Show")],
  ["myanimelist", () => markMalWatching("mal:7", "Show")],
] as const)
  test(`${site}: ${send} is on its way or waits when the profile changes`, async () => {
    const done = await start(["sam"], false);
    try {
      let go = () => {};
      held = { what: site, go: new Promise((resolve) => (go = resolve)) };
      const first = send();
      const second =
        site === "anilist"
          ? syncAnimeProgress("anilist:8", 2, "Other")
          : syncMalProgress("mal:8", 2, "Other");
      await wait();
      assert.deepEqual(names(site), ["robin"]);
      await open("sam");
      held = null;
      go();
      await act(async () => void (await Promise.all([first, second])));
      await wait(200);
      assert.deepEqual(names(site), ["robin"]);
      await act(async () => send());
      assert.deepEqual(names(site), ["robin", "sam"], "Sam's own still goes out");
    } finally {
      await done();
    }
  });
