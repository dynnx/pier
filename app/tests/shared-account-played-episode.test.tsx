// Two people use one Stremio account, and an episode one of them saw is ticked for both. Playing it
// to the end makes it the other one's own as well, for their other devices (BUG 786).
import assert from "node:assert/strict";
import test from "node:test";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { applyRemoteWatched, isManuallyWatched, resetManualWatchedCache } =
  await import("../src/lib/manual-watched.ts");
const { noteFromAccount } = await import("../src/lib/ticks-of.ts");
const { watchedShelf } = await import("../src/lib/tv-link/watched-store.ts");
const { ticksOf } = await import("../src/lib/tv-link/watched-lines.ts");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { useResumeAutosave } = await import("../src/views/player/hooks/use-resume-autosave.ts");
const { useState } = await import("react");

globalThis.fetch = window.fetch = (async () => Response.json({ result: [] })) as typeof fetch;

const show = {
  id: "tt100",
  type: "series",
  name: "Show",
  videos: [1, 2].map((episode) => ({ id: `tt100:1:${episode}`, season: 1, episode })),
} as any;

let watch: (seconds: number) => Promise<void>;
function Player({ snap }: { snap: PlayerSnapshot }) {
  useResumeAutosave({
    src: { url: "https://film.invalid/1", meta: show, episode: { season: 1, episode: 1 } },
    snap,
    season: 1,
    episode: 1,
    resolvedImdbId: "tt100",
    resolvedImdbVerified: true,
  } as any);
  return null;
}
function Page() {
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null);
  watch = async (seconds) => {
    const loading = { ...emptySnapshot, status: "loading" as const };
    await act(async () => setSnap(loading));
    const playing = { ...loading, status: "playing" as const, durationSec: 3600 };
    await act(async () => setSnap({ ...playing, positionSec: seconds }));
    await act(async () => setPlaybackClock(seconds, seconds));
    await act(async () => setSnap(null));
  };
  return snap && <Player snap={snap} />;
}

for (const [sharing, shareStremioWith, alexsAccountAsSam] of [
  ["both are signed in to it", null, "alexs"],
  ["Sam picked Alex's", "alex", null],
] as const)
  test(`an episode Alex saw is Sam's too once Sam plays it to the end: ${sharing}`, async () => {
    twoPeople("Pier");
    resetManualWatchedCache();
    const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
    Object.assign(state.profiles[1], { kid: null, shareStremioWith });
    localStorage.setItem(PROFILES_KEY, JSON.stringify(state));
    const signIn = (id: string, account: string) =>
      localStorage.setItem(
        stremioSessionKey(id),
        JSON.stringify({ authKey: `key-${id}`, user: { _id: account, email: "a@b.invalid" } }),
      );
    signIn("alex", "alexs");
    if (alexsAccountAsSam) signIn("sam", alexsAccountAsSam);
    const close = await mount(
      <AuthProvider>
        <Page />
      </AuthProvider>,
    );
    const fromAccount = () => {
      noteFromAccount(["tt100|1|1"]);
      applyRemoteWatched("tt100", [{ season: 1, episode: 1 }], []);
    };
    const file: Record<string, unknown> = {};
    const told = () => {
      Object.assign(file, watchedShelf.round(file, Date.now()));
      return ticksOf((file["seen|tt100|1"] as { v: unknown } | undefined)?.v)["1"] ?? 0;
    };
    try {
      fromAccount();
      await open("Sam");
      if (alexsAccountAsSam) fromAccount();
      await wait(20);
      assert.ok(isManuallyWatched("tt100", 1, 1), "shown as watched");
      assert.equal(told(), 0);
      await watch(900);
      assert.equal(told(), 0, "not at its start");
      await watch(3500);
      const at = told();
      assert.ok(at > 1);
      assert.equal(told(), at);
    } finally {
      await close();
    }
  });
