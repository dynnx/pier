// The title page stays open under the player. After watching on, its button has to mean the
// episode that was playing last, not the one the account had when the page was opened.
import assert from "node:assert/strict";
import test from "node:test";
import type { PlayerSnapshot } from "../src/lib/player/bridge.ts";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

const { useState } = await import("react");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { localToLibraryItem } = await import("../src/lib/continue-watching.ts");
const { dismissCw } = await import("../src/lib/cw-dismiss.ts");
const { forgetLocalCw, localCwEntryMerged } = await import("../src/lib/local-cw.ts");
const { stremioSessionKey } = await import("../src/lib/stremio-session.ts");
const { PROFILES_KEY } = await import("../src/lib/settings/profile-store.ts");
const { useBpLibraryItem } = await import("../src/views/big-picture/use-bp-library-item.ts");
const { useBpSavedPlace } = await import("../src/views/big-picture/detail/bp-saved-place.ts");
const { bpResumeMark } = await import("../src/views/big-picture/detail/bp-resume-mark.ts");

const { emptySnapshot } = await import("../src/lib/player/bridge.ts");
const { setPlaybackClock } = await import("../src/lib/player/playback-clock.ts");
const { useResumeAutosave } = await import("../src/views/player/hooks/use-resume-autosave.ts");

const HOUR = 3_600_000;
const show = {
  id: "tt100",
  type: "series",
  name: "Show",
  videos: [1, 2, 3, 4, 5, 6].map((episode) => ({
    id: `tt100:1:${episode}`,
    season: 1,
    episode,
    released: "2020-01-01T00:00:00Z",
  })),
} as any;

test("after watching on, the open title page means the episode played last", async () => {
  twoPeople("Pier");
  forgetLocalCw();
  const state = JSON.parse(localStorage.getItem(PROFILES_KEY)!);
  localStorage.setItem(
    stremioSessionKey(state.activeId),
    JSON.stringify({ authKey: "key", user: { _id: "1", email: "a@b.invalid" } }),
  );
  const started = Date.now() - HOUR;
  const elsewhere = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = window.fetch = (async (input: unknown, init?: RequestInit) => {
    if (!/datastoreGet/.test(String(input) + String(init?.body))) return Response.json({});
    asked += 1;
    return Response.json({
      result: [
        {
          _id: "tt100",
          type: "series",
          name: "Show",
          removed: false,
          temp: false,
          _mtime: new Date(started).toISOString(),
          state: { season: 1, episode: 3, timeOffset: 600_000, duration: HOUR },
        },
      ],
    });
  }) as typeof fetch;
  let shown = "";
  let watch: (episode: number, seconds: number) => Promise<void>;
  function Player({ episode, snap }: { episode: number; snap: PlayerSnapshot }) {
    useResumeAutosave({
      src: { url: `https://film.invalid/${episode}`, meta: show, episode: { season: 1, episode } },
      snap,
      season: 1,
      episode,
      resolvedImdbId: "tt100",
      resolvedImdbVerified: true,
    } as any);
    return null;
  }
  function Page() {
    const [playing, setPlaying] = useState<{ episode: number; snap: PlayerSnapshot } | null>(null);
    watch = async (episode, seconds) => {
      const loading = { ...emptySnapshot, status: "loading" as const };
      await act(async () => setPlaying({ episode, snap: loading }));
      const snap = { ...loading, status: "playing" as const, positionSec: seconds };
      await act(async () => setPlaying({ episode, snap: { ...snap, durationSec: 3600 } }));
      await act(async () => setPlaybackClock(seconds, seconds));
      await act(async () => setPlaying(null));
    };
    const { item } = useBpLibraryItem("tt100", "tt100");
    const entry = useBpSavedPlace(show, "tt100", null, item);
    const { ep } = bpResumeMark(show, entry, { byKey: new Map() } as any) as any;
    shown = `${ep.season ?? ep.imdbSeason}:${ep.episode ?? ep.imdbEpisode}`;
    return playing && <Player {...playing} />;
  }
  const close = await mount(
    <AuthProvider>
      <Page />
    </AuthProvider>,
  );
  try {
    await wait(50);
    assert.ok(asked > 0, "the account was asked");
    assert.equal(shown, "1:3");
    await watch(5, 900);
    assert.equal(shown, "1:5");
    await watch(5, 3500);
    assert.equal(shown, "1:6", "the end of it leads to the next one");
    await act(async () => dismissCw(localToLibraryItem(localCwEntryMerged("tt100")!), null));
    assert.equal(shown, "1:3", "taken off Continue Watching, the account's place counts again");
    await watch(4, 900);
    assert.equal(shown, "1:4", "until something is played");
  } finally {
    await close();
    globalThis.fetch = window.fetch = elsewhere;
  }
});
