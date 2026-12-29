import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { forgetLocalCw, saveLocalCw } from "../src/lib/local-cw";
import { isMovieWatchedLocal } from "../src/lib/movie-watched";
import { saveNuvioState } from "../src/lib/nuvio/nuvio-client";
import { buildNuvioPlaybackItems } from "../src/lib/nuvio/nuvio-playback";
import type { NuvioWatchProgress } from "../src/lib/nuvio/nuvio-types";
import { resolveStartMs } from "../src/lib/player/resume-start";
import { setCurrentWatchedThresholds } from "../src/lib/watched-threshold";

const kept = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, String(value)),
  removeItem: (key: string) => void kept.delete(key),
  clear: () => kept.clear(),
  key: (index: number) => [...kept.keys()][index] ?? null,
  get length() {
    return kept.size;
  },
} as Storage;
(globalThis as unknown as Record<string, unknown>).window ??= {
  dispatchEvent: () => true,
  addEventListener() {},
  removeEventListener() {},
};

const FILM = "tt7000001";
const MINUTE = 60_000;

/** A Nuvio profile on this device, with the limit the person chose for films. */
function nuvio(t: TestContext, limit: number | null) {
  kept.clear();
  forgetLocalCw();
  kept.set("harbor.account-provider", "nuvio");
  saveNuvioState({
    session: {
      access_token: "test-token",
      refresh_token: "test-refresh",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      user: { id: "watched-limit" },
    },
    profiles: [{ id: "one", name: "One", profile_index: 1, user_id: "watched-limit" }],
    activeProfileIndex: 1,
    lastSyncedAt: null,
  });
  setCurrentWatchedThresholds({ animeWatchedThreshold: null, nonAnimeWatchedThreshold: limit });
  t.after(() =>
    setCurrentWatchedThresholds({ animeWatchedThreshold: null, nonAnimeWatchedThreshold: null }),
  );
}

const cloud = (percent: number): NuvioWatchProgress => ({
  profile_id: 1,
  content_id: FILM,
  progress_key: FILM,
  progress_seconds: percent * 60,
  duration_seconds: 100 * 60,
  last_watched: Date.now() - MINUTE,
  updated_at: new Date(Date.now() - MINUTE).toISOString(),
});

const places = (percent: number | null) =>
  buildNuvioPlaybackItems(percent === null ? [] : [cloud(percent)], 1).map(
    (item) => (item.state?.timeOffset ?? 0) / MINUTE,
  );

test("with the limit on 95 a film at 93 % from Nuvio is kept, isn't watched and goes on there", async (t) => {
  nuvio(t, 95);
  assert.deepEqual(places(93), [93]);
  assert.equal(isMovieWatchedLocal(FILM), false);
  const start = await resolveStartMs({ metaId: FILM, authKey: null, finishRatio: 0.95 });
  assert.deepEqual([start.ms / MINUTE, start.finished], [93, false]);
});

test("with the limit on 95 a film at 93 % saved on this device is kept too", (t) => {
  nuvio(t, 95);
  saveLocalCw(
    {
      id: FILM,
      type: "movie",
      name: "A film",
      positionMs: 93 * MINUTE,
      durationMs: 100 * MINUTE,
      external: "nuvio",
      t: Date.now() - MINUTE,
    },
    "nuvio-1",
  );
  assert.deepEqual(places(null), [93]);
});

for (const [limit, percent] of [
  [95, 96],
  [null, 93],
  [80, 93],
] as const)
  test(`a film at ${percent} % is watched with the limit ${limit ?? "not chosen"}`, (t) => {
    nuvio(t, limit);
    assert.deepEqual(places(percent), []);
    assert.equal(isMovieWatchedLocal(FILM), true);
  });
