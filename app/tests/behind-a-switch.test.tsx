// A grown-up's film plays when another profile opens, a child's or a grown-up's, from the phone's page or because the open
// profile was deleted on another device. No place, tick or row of it becomes the next one's, here or in
// their account, and the grown-up loses nothing (BUG 982).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { useState } from "react";
import { act, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { PlayerSrc } from "../src/lib/view.tsx";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";

// Vite hands the player a stylesheet as text and finds a name with a dot in it.
registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
globalThis.self ??= window;
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { AuthProvider, useAuth } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { RemoteOpenBridge } = await import("../src/lib/remote/remote-open-bridge.tsx");
const { KidPlayGate } = await import("../src/components/kid-play-gate.tsx");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { applyRoster, readLocalRoster } = await import("../src/lib/profile-sync/roster-store.ts");
const { enterBigPicture, exitBigPicture } = await import("../src/lib/big-picture.tsx");
const { PRIVATE_PREFIX } = await import("../src/lib/resume.ts");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { useResumeAutosave } = await import("../src/views/player/hooks/use-resume-autosave.ts");
const { useStremioSync } = await import("../src/views/player/hooks/use-stremio-sync.ts");
const { usePlayerExit } = await import("../src/views/player/hooks/use-player-exit.ts");
const { getWatchedBy } = await import("../src/lib/watched-by.ts");
after(() => setTimeout(() => process.exit(), 100));

let id = "";
let puts: { who: string; item: any }[] = [];
globalThis.fetch = window.fetch = (async (input: unknown, init?: RequestInit) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  const n = Number(id.slice(2));
  const us = [{ iso_3166_1: "US", release_dates: [{ certification: "G" }], rating: "TV-Y" }];
  if (pathname.includes(`/find/${id}`))
    return Response.json({ movie_results: [{ id: n }], tv_results: [{ id: n }] });
  if (pathname.endsWith(`/movie/${n}`) || pathname.endsWith(`/tv/${n}`))
    return Response.json({
      id: n,
      title: "The Film",
      name: "The Film",
      imdb_id: id,
      external_ids: { imdb_id: id },
      release_date: "1994-01-01",
      first_air_date: "1994-01-01",
      release_dates: { results: us },
      content_ratings: { results: us },
    });
  if (pathname.includes("datastore")) {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (pathname.endsWith("datastorePut")) {
      for (const item of body.changes) puts.push({ who: body.authKey, item });
      return Response.json({ result: { success: true } });
    }
    return Response.json({ result: [] });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;

let view: ReturnType<typeof useView>;
let close: () => Promise<void>;
let plays: (seconds: number, status?: PlayerSnapshot["status"]) => Promise<void>;
const ref = <T,>(current: T) => ({ current });
const [none, bridge, casting] = [async () => {}, ref(null), ref(false)];
function Player({ src }: { src: PlayerSrc }) {
  const [snap, setSnap] = useState<PlayerSnapshot>({ ...emptySnapshot, status: "loading" });
  const { authKey } = useAuth();
  const [season, episode] = [src.episode?.season, src.episode?.episode];
  const known = { resolvedImdbId: id, resolvedImdbVerified: true };
  useResumeAutosave({ src, snap, season, episode, ...known });
  useStremioSync({ src, snap, authKey, ...known, resolutionSettled: true });
  close = usePlayerExit({
    src,
    snap,
    season,
    episode,
    bridgeRef: bridge,
    liveUrl: src.url,
    liveStreamRef: src.streamRef,
    inRoom: false,
    isHost: false,
    instantPlay: false,
    captureExitSnapshot: none,
    exitPip: none,
    castActiveRef: casting,
    stopCast: none,
    publishState: () => {},
    notifyHostLeaving: () => {},
    clearInvite: () => {},
    exitPlayback: view.exitPlayback,
    openPicker: view.openPicker,
  } as never).closePlayer;
  plays = async (positionSec, status = "playing") => {
    await act(async () => setSnap({ ...emptySnapshot, status, durationSec: 3600, positionSec }));
    await act(async () => setPlaybackClock(positionSec, positionSec));
    await wait();
  };
  return null;
}
function Screen() {
  view = useView();
  return view.player ? (
    <KidPlayGate meta={view.player.meta} src={view.player}>
      <Player src={view.player} />
    </KidPlayGate>
  ) : null;
}

/** Every key of this person that names the film. */
const keysOf = (who: string) =>
  Object.keys(localStorage).filter(
    (key) => key.endsWith(`.${who}`) && localStorage.getItem(key)!.includes(id),
  );
const placeOf = (who: string) =>
  Object.values(
    JSON.parse(localStorage.getItem(PRIVATE_PREFIX + who) ?? "{}") as Record<
      string,
      { ms: number }
    >,
  ).map((one) => one.ms / 1000);

let count = 0;
for (const next of ["child", "grown-up"] as const)
  for (const type of ["movie", "series"] as const)
    for (const how of [
      "the phone opens the next one",
      "their profile was deleted elsewhere",
    ] as const)
      for (const at of [900, 3550])
        for (const shared of [false, true])
          test(`to a ${next}: ${type} at ${at} of 3600 s, ${how}, ${shared ? "one account for all" : "own accounts"}`, async () => {
            id = `tt03333${String(count++).padStart(2, "0")}`;
            twoPeople("Pier", { tmdbKey: "key", subtitlePreselect: false });
            const [alex, sam] = JSON.parse(localStorage.getItem(PROFILES_KEY)!).profiles;
            if (next === "grown-up") sam.kid = null;
            const robin = { ...alex, id: "robin", name: "Robin", isPrimary: false };
            if (shared) sam.shareStremioWith = robin.shareStremioWith = "alex";
            // Sam is the first in the list, so theirs opens when the open one is gone.
            const profiles = [sam, alex, robin];
            localStorage.setItem(PROFILES_KEY, JSON.stringify({ profiles, activeId: "robin" }));
            for (const who of shared ? ["alex"] : ["alex", "sam", "robin"])
              localStorage.setItem(
                stremioSessionKey(who),
                JSON.stringify({ authKey: `key-${who}`, user: { _id: who, email: "a@b.invalid" } }),
              );
            puts = [];
            setPlaybackClock(0, 0);
            enterBigPicture();
            const done = await mount(
              <AuthProvider>
                <TogetherProvider>
                  <ViewProvider>
                    <SettingsProfileBridge />
                    <RemoteOpenBridge />
                    <Screen />
                  </ViewProvider>
                </TogetherProvider>
              </AuthProvider>,
            );
            try {
              await wait();
              const film = {
                meta: { id, type, name: "The Film" },
                episode: type === "series" ? { season: 1, episode: 1 } : undefined,
                url: "https://quiet.example/film.mp4",
                title: "The Film",
                streamRef: { addonId: "quiet.example" },
              };
              await act(async () => view.openPlayer(film as never));
              await plays(600);
              await plays(at);
              if (how.startsWith("the phone"))
                await act(
                  async () =>
                    void window.dispatchEvent(
                      new CustomEvent("harbor:remote-set-profile", { detail: "sam" }),
                    ),
                );
              else {
                const replaceWith = readLocalRoster().filter((one) => one.id !== "robin");
                await act(
                  async () =>
                    void applyRoster({ replaceWith, dropLocalIds: ["robin"], syncIdByLocalId: {} }),
                );
              }
              for (let i = 0; i < 10; i++) await wait(30);
              assert.equal(now.activeProfile?.id, "sam");
              // Where it isn't closed the next one watches on and closes it.
              if (view.player) {
                if (at < 3000) await plays(1300, "paused");
                await act(async () => close());
              }
              await wait(100);
              assert.deepEqual(keysOf("sam"), []);
              assert.equal(getWatchedBy(id), "robin");
              const account = shared ? "key-alex" : "key-robin";
              assert.deepEqual([...new Set(puts.map((one) => one.who))], [account]);
              const { timeOffset, flaggedWatched } = puts.at(-1)!.item.state;
              assert.deepEqual([timeOffset, flaggedWatched], [at * 1000, at > 3000 ? 1 : 0]);
              assert.deepEqual(placeOf("robin"), at > 3000 ? [] : [at]);
            } finally {
              await done();
              exitBigPicture();
            }
          });
