import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { selectSourceCandidate } from "../src/lib/music/source-selection";
import { shouldResolvePreferredSource } from "../src/lib/music/source-version";
import { adoptRequestedIdentity } from "../src/lib/music/queue-source";
import { queueTrackKey } from "../src/lib/music/queue-order";
import { queueInsertAfterManualBlock, markManuallyQueued } from "../src/lib/music/queue-insert";
import { youtubeRestrictionDelay } from "../src/lib/music/youtube-restriction";
import { sameMusicTrack } from "../src/lib/music/track-identity";
import type { MusicTrack } from "../src/lib/music/types";

const spotify: MusicTrack = {
  id: "spotify:track:one",
  connectorId: "spotify",
  title: "One",
  artist: "Artist",
  artwork: "",
  durationSeconds: 180,
  durationLabel: "3:00",
};
const alternative: MusicTrack = { ...spotify, id: "soundcloud:one", connectorId: "soundcloud" };

function fixture(
  failImmediately = false,
  youtubeFailure?: string,
  preferred = "spotify",
  preferredLookup?: (track: MusicTrack) => Promise<MusicTrack[]>,
  noRecovery = false,
  offline = false,
) {
  const source = readFileSync(new URL("../src/lib/music/player.ts", import.meta.url), "utf8");
  const tree = ts.createSourceFile("player.ts", source, ts.ScriptTarget.Latest, true);
  const functions = tree.statements.filter(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      [
        "playMusic",
        "nextPlayableSource",
        "recoverySources",
        "skipUnavailableTrack",
        "handlePlaybackEvent",
        "resumeBrokenSong",
        "toggleMusicPlayback",
        "pauseMusicPlayer",
        "withoutDoubles",
        "setMusicQueue",
      ].includes(node.name?.text ?? ""),
  );
  const declarations = `let explicitSource=null, playRequest=0, observedPause=null, resumeAt=null,
    recoverPlayback=null, audioReady=null, enginePrimed=false, pendingSpeakerDevice=null,
    returningToComputer=false, speakerTransfer=false; const autoSkipped=new Set();
    const SOURCE_ATTEMPT_CEILING=6, SKIPS_IN_A_ROW=3, EARLY_END_SECONDS=15, SOURCE_TTL_MS=120000;
    export const failLater=(message)=>handlePlaybackEvent({event:"player-failure",reason:message,trackId:state.current?.id,connectorId:state.current?.connectorId});
    export const eofError=()=>handlePlaybackEvent({event:"end-file",reason:"error"});
    export const loaded=()=>handlePlaybackEvent({event:"file-loaded"});
    let brokenAt=null, lastSeek=null, endHandledAt=0;
    export const ended=()=>{ endHandledAt=0; handlePlaybackEvent({event:"end-file",reason:"eof"}); };
    export const sought=(position)=>{ lastSeek={position,at:Date.now()}; };
    let pendingRecommendationEnd=null;`;
  const output = ts.transpileModule(
    declarations + functions.map((node) => node.getText(tree)).join("\n"),
    {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    },
  ).outputText;
  const state = {
    phase: "idle",
    current: null as MusicTrack | null,
    queue: [] as MusicTrack[],
    queueIndex: 0,
    currentTime: 0,
    duration: 180,
    volume: 0.5,
    recents: [],
    likedIds: [],
    likedTracks: [],
    error: null,
  };
  const attempts: MusicTrack[] = [];
  const commands: string[] = [];
  const seeks: number[] = [];
  const nexts: (string | undefined)[] = [];
  let lookups = 0;
  const lookupConnectors: (string | undefined)[] = [];
  const scope = {
    state,
    isOffline: () => offline,
    nextMusic: () => void nexts.push(state.current?.id),
    ownsMusicVideo: () => false,
    seekMusic: (position: number) => {
      seeks.push(position);
    },
    queueTrackKey,
    youtubeRestrictionDelay,
    nextTrackWarmup: { suspendFor: () => {} },
    musicAdvance: (queue: MusicTrack[], index: number) => {
      assert.ok(noRecovery, "Must not skip a temporarily restricted track");
      return queue[index + 1] ?? null;
    },
    shouldResolvePreferredSource,
    selectSourceCandidate,
    adoptRequestedIdentity,
    sameMusicTrack,
    isRadioTrack: () => false,
    initializeMusic: async () => {},
    cancelMusicQueueAutomation: () => {},
    musicPlayerWasClosed: () => false,
    setMusicPlayerClosed: () => {},
    publish: (patch: unknown) => Object.assign(state, patch),
    clearSpotifyStartupWatchdog: () => {},
    armSpotifyStartupWatchdog: () => {},
    beginMusicQueue: () => {},
    isPlaylistOrigin: () => false,
    getMusicPlaybackOrigin: () => null,
    playlistAutoplayEnabled: () => false,
    hasMusicQueueAutomation: () => false,
    playlistAutoplaySeeds: null,
    playlistRecommendations: [],
    resetMusicOrder: () => {},
    pinSourceFor: () => {},
    peekPinnedSource: () => null,
    rankByExplicitness: (candidates: unknown[]) => candidates,
    explicitnessOf: () => 0,
    musicPlaybackSourceAllowed: () => true,
    readMusicPreference: () => preferred,
    clampMusicVolume: (volume: number) => volume,
    sourcesFor: async (track: MusicTrack, _ttl?: number, _fresh?: boolean, connector?: string) => {
      lookups++;
      lookupConnectors.push(connector);
      if (connector && preferredLookup)
        return (await preferredLookup(track)).map((t) => ({
          connectorId: t.connectorId,
          health: "healthy",
          track: t,
        }));
      return noRecovery
        ? []
        : [{ connectorId: "soundcloud", health: "healthy", track: alternative }];
    },
    filterBlockedTracks: (tracks: MusicTrack[]) => tracks,
    restoreManualQueue: () => {},
    usableCheckpointPosition: () => 0,
    restoreMusicTransport: () => {},
    invoke: async (command: string, args: { track: MusicTrack }) => {
      commands.push(command);
      if (command !== "music_play_track") return;
      attempts.push(args.track);
      if (youtubeFailure && args.track.connectorId === "youtube") throw new Error(youtubeFailure);
      if (failImmediately && args.track.connectorId === "spotify")
        throw new Error("Spotify unavailable");
    },
    stopCastOwner: async () => {},
    ensureNativeEvents: async () => {},
    updateMediaSession: () => {},
    likedIdsFor: () => [],
    isMusicLiked: () => false,
    getMusicSpeakerState: () => ({ active: false }),
    deckAdoption: { deck: () => 0 },
    require: () => ({ unhideMusicRecent: () => {} }),
  };
  const exports: {
    playMusic?: typeof import("../src/lib/music/player").playMusic;
    failLater?: (message: string) => void;
    eofError?: () => void;
    loaded?: () => void;
    ended?: () => void;
    sought?: (position: number) => void;
    toggleMusicPlayback?: () => void;
    pauseMusicPlayer?: () => void;
    setMusicQueue?: typeof import("../src/lib/music/player").setMusicQueue;
  } = {};
  new Function(...Object.keys(scope), "exports", output)(...Object.values(scope), exports);
  return {
    play: exports.playMusic!,
    failLater: exports.failLater!,
    eofError: exports.eofError!,
    loaded: exports.loaded!,
    ended: exports.ended!,
    sought: exports.sought!,
    nexts,
    toggle: exports.toggleMusicPlayback!,
    pauseForFilm: exports.pauseMusicPlayer!,
    setQueue: exports.setMusicQueue!,
    commands,
    seeks,
    state,
    attempts,
    lookups: () => lookups,
    lookupConnectors,
  };
}

test("an explicitly selected Spotify source reports immediate failure without switching providers", async () => {
  const h = fixture(true);
  await assert.rejects(
    h.play(spotify, [spotify], undefined, false, false, true),
    /Spotify unavailable/,
  );
  assert.deepEqual(h.attempts, [spotify]);
  assert.equal(h.lookups(), 0);
  assert.equal(h.state.current?.connectorId, "spotify");
  assert.deepEqual(h.state.queue, [spotify]);
  assert.equal(h.state.phase, "error");
  assert.equal(h.state.error, "Spotify unavailable");
});

test("an explicitly selected source also stays selected when its engine fails later", async () => {
  const h = fixture();
  await h.play(spotify, [spotify], undefined, false, false, true);
  h.failLater("Spotify session ended");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.attempts, [spotify]);
  assert.equal(h.lookups(), 0);
  assert.equal(h.state.phase, "error");
  assert.equal(h.state.error, "Spotify session ended");
});

test("automatic playback still recovers and a new request clears the manual source choice", async () => {
  const h = fixture(true);
  await assert.rejects(h.play(spotify, [spotify], undefined, false, false, true));
  await h.play(spotify);
  assert.deepEqual(
    h.attempts.map((track) => track.connectorId),
    ["spotify", "spotify", "soundcloud"],
  );
  assert.equal(h.lookups(), 1);
  assert.equal(h.state.current?.connectorId, "soundcloud");
  assert.equal(h.state.error, null);
});

test("YouTube restrictions stop source fallback and automatic skipping, retaining the queue", async () => {
  const message = "YouTube rate limit. Wait 120 seconds before retrying.";
  const h = fixture(false, message, "youtube");
  const song = { ...spotify, id: "yt:one", connectorId: "youtube" };
  await assert.rejects(
    h.play(song, [song, alternative], undefined, true, true),
    /YouTube rate limit/,
  );
  assert.equal(h.attempts.length, 1);
  assert.equal(h.lookups(), 0);
  assert.deepEqual(h.state.queue, [song, alternative]);
  assert.equal(h.state.current?.id, song.id);
  assert.equal(h.state.phase, "error");
  assert.equal(h.state.error, message);
});

test("a later browser verification error preserves the current song", async () => {
  const h = fixture();
  const song = { ...spotify, id: "yt:one", connectorId: "youtube" };
  await h.play(song, [song, alternative], undefined, false, false, true);
  h.failLater("YouTube requires browser verification. Wait 120 seconds before retrying.");
  assert.equal(h.lookups(), 0);
  assert.equal(h.state.phase, "error");
  assert.deepEqual(h.state.queue, [song, alternative]);
});

test("each playlist track resolves the preferred provider without waiting for full fan-out", async () => {
  const second = { ...spotify, id: "spotify:track:two", title: "Two" };
  const h = fixture(false, undefined, "youtube", async (t) => [
    { ...t, connectorId: "youtube", id: "yt:" + t.id },
  ]);
  await h.play(spotify, [spotify, second]);
  await h.play(second, h.state.queue, undefined, true);
  assert.deepEqual(h.lookupConnectors, ["youtube", "youtube"]);
  assert.deepEqual(
    h.attempts.map((t) => t.connectorId),
    ["youtube", "youtube"],
  );
  assert.equal(h.state.queue.length, 2);
  assert.equal(h.state.current?.collectionOrigin?.id, second.id);
});

test("a preferred lookup timeout does not silently switch or skip the song", async () => {
  const h = fixture(false, undefined, "youtube", async () => {
    throw new Error("Preferred music source lookup timed out");
  });
  await assert.rejects(
    h.play(spotify, [spotify, alternative], undefined, true, true),
    /lookup timed out/,
  );
  assert.deepEqual(h.lookupConnectors, ["youtube"]);
  assert.equal(h.attempts.length, 0);
  assert.equal(h.state.phase, "error");
  assert.deepEqual(h.state.queue, [spotify, alternative]);
});

test("a genuine preferred no-match may fall back and the next song tries the preference again", async () => {
  const second = { ...spotify, id: "spotify:track:two", title: "Two" };
  const h = fixture(false, undefined, "youtube", async (t) =>
    t.id === spotify.id ? [] : [{ ...t, connectorId: "youtube", id: "yt:two" }],
  );
  await h.play(spotify, [spotify, second]);
  await h.play(second, h.state.queue, undefined, true);
  assert.deepEqual(h.lookupConnectors, ["youtube", undefined, "youtube"]);
  assert.deepEqual(
    h.attempts.map((t) => t.connectorId),
    ["soundcloud", "youtube"],
  );
});

test("an explicit upload choice does not suppress preferred lookup on the next recording", async () => {
  const second = { ...spotify, id: "spotify:track:two", title: "Two" };
  const h = fixture(false, undefined, "youtube", async (t) => [
    { ...t, connectorId: "youtube", id: "yt:two" },
  ]);
  await h.play(spotify, [spotify, second], undefined, false, false, true);
  await h.play(second, h.state.queue, undefined, true);
  assert.deepEqual(h.lookupConnectors, ["youtube"]);
  assert.deepEqual(
    h.attempts.map((t) => t.connectorId),
    ["spotify", "youtube"],
  );
});

test("late playback failure retains both batches added since the song started", async () => {
  const h = fixture(false, undefined, "spotify", undefined, true);
  const following = { ...spotify, id: "spotify:track:following", title: "Following" };
  await h.play(spotify, [spotify, following], undefined, true, true);
  const batches = ["first", "second"].flatMap((batch) =>
    Array.from({ length: 60 }, (_, index) => ({
      ...spotify,
      id: `${batch}:${index}`,
      title: `${batch}:${index}`,
    })),
  );
  for (const track of batches) {
    h.state.queue = queueInsertAfterManualBlock(h.state.queue, track, h.state.queueIndex);
    markManuallyQueued(track);
  }
  const expected = h.state.queue.map(queueTrackKey);
  h.failLater("Spotify unavailable");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.state.queue.map(queueTrackKey), expected);
  assert.equal(h.state.current?.id, batches[0].id);
});

test("a late unavailable track respects removals and reordering", async () => {
  const h = fixture(false, undefined, "spotify", undefined, true);
  const removed = { ...spotify, id: "removed" };
  const first = { ...spotify, id: "reordered-first" };
  const second = { ...spotify, id: "reordered-second" };
  await h.play(spotify, [spotify, removed, first, second], undefined, true, true);
  h.state.queue = [spotify, second, first];
  h.failLater("Spotify unavailable");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.state.queue, [spotify, second, first]);
  assert.equal(h.state.current?.id, second.id);
});

test("automatic advancement retains edits made before initialization resumes", async () => {
  const h = fixture();
  const next = { ...spotify, id: "next" };
  const added = { ...spotify, id: "added-during-advance" };
  await h.play(spotify, [spotify, next]);
  const pending = h.play(next, h.state.queue, undefined, true, true);
  h.state.queue = [...h.state.queue, added];
  await pending;
  assert.deepEqual(h.state.queue, [spotify, next, added]);
});

test("a paused Spotify session exiting never starts a fallback or advances the queue", async () => {
  const h = fixture();
  const next = { ...spotify, id: "next-after-pause" };
  await h.play(spotify, [spotify, next], undefined, true, true);
  h.state.phase = "paused";
  h.failLater("Soloist single-track playback exited unexpectedly");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.attempts, [spotify]);
  assert.equal(h.lookups(), 0);
  assert.equal(h.state.phase, "paused");
  assert.deepEqual(h.state.queue, [spotify, next]);
  assert.equal(h.state.error, null);
});

test("an explicitly selected paused Spotify source stays paused without an error", async () => {
  const h = fixture();
  await h.play(spotify, [spotify], undefined, false, false, true);
  h.state.phase = "paused";
  h.failLater("Soloist single-track playback exited unexpectedly");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.state.phase, "paused");
  assert.equal(h.state.error, null);
  assert.equal(h.state.current?.connectorId, "spotify");
  assert.equal(h.attempts.length, 1);
});

test("resuming an expired paused session reloads Spotify and restores its saved position", async () => {
  const h = fixture();
  const next = { ...spotify, id: "next-after-resume" };
  await h.play(spotify, [spotify, next], undefined, false, false, true);
  h.loaded();
  h.state.phase = "paused";
  h.state.currentTime = 42;
  h.failLater("Soloist exited while paused");
  h.failLater("Duplicate exit notification");
  h.loaded(); // A late notification from the exited engine cannot resume playback.
  assert.equal(h.state.currentTime, 42);
  assert.equal(h.state.phase, "paused");
  h.toggle();
  await new Promise((resolve) => setImmediate(resolve));
  h.loaded();
  assert.deepEqual(h.attempts, [spotify, spotify]);
  assert.equal(h.lookups(), 0);
  assert.deepEqual(h.seeks, [42]);
  assert.deepEqual(h.state.queue, [spotify, next]);
  assert.equal(h.state.phase, "playing");
});

test("an end-file error during pause also defers playback recovery", async () => {
  const h = fixture();
  await h.play(spotify);
  h.loaded();
  h.state.phase = "paused";
  h.eofError();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.attempts, [spotify]);
  assert.equal(h.state.phase, "paused");
  assert.equal(h.lookups(), 0);
});

const album = Array.from({ length: 8 }, (_, index) => ({
  ...spotify,
  id: `album:${index}`,
  title: `Song ${index}`,
}));
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

test("songs that fail one after another stop the queue at the first of them", async () => {
  const h = fixture(true, undefined, "spotify", undefined, true);
  await h.play(album[2], album, undefined, true, true).catch(() => {});
  await settled();
  assert.equal(h.attempts.length, 3);
  assert.equal(h.state.current?.id, "album:2");
  assert.equal(h.state.queueIndex, 2);
  assert.equal(h.state.phase, "error");
  assert.deepEqual(h.state.queue, album);
});

test("one song that cannot play is still skipped, and so are two", async () => {
  for (const good of [3, 4]) {
    const h = fixture(true, undefined, "spotify", undefined, true);
    const queue = album.map((track, index) =>
      index === good ? { ...track, connectorId: "soundcloud" } : track,
    );
    await h.play(queue[2], queue, undefined, true, true).catch(() => {});
    await settled();
    assert.equal(h.state.current?.id, `album:${good}`);
    assert.notEqual(h.state.phase, "error");
  }
});

test("without a connection the queue stays where it is, or goes to a song on this computer", async () => {
  const h = fixture(true, undefined, "spotify", undefined, true, true);
  await h.play(album[2], album, undefined, true, true).catch(() => {});
  await settled();
  assert.deepEqual(
    h.attempts.map((track) => track.id),
    ["album:2"],
  );
  assert.equal(h.state.current?.id, "album:2");
  assert.equal(h.state.phase, "error");
  const mixed = album.map((track, index) =>
    index === 6 ? { ...track, connectorId: "local" } : track,
  );
  const saved = fixture(true, undefined, "spotify", undefined, true, true);
  await saved.play(mixed[2], mixed, undefined, true, true).catch(() => {});
  await settled();
  assert.deepEqual(
    saved.attempts.map((track) => track.id),
    ["album:2", "album:6"],
  );
  assert.equal(saved.state.current?.id, "album:6");
});

/** Playing, this far into a song of 180 seconds. */
async function playingAt(position: number, track: MusicTrack = spotify, offline = false) {
  const h = fixture(false, undefined, "spotify", undefined, true, offline);
  await h.play(track, [track, { ...spotify, id: "next", title: "Next" }]);
  h.loaded();
  h.state.currentTime = position;
  return h;
}

test("a stream that breaks off halfway is opened again at that place", async () => {
  const h = await playingAt(70);
  h.ended();
  await settled();
  h.loaded();
  assert.deepEqual(h.nexts, []);
  assert.deepEqual(h.attempts, [spotify, spotify]);
  assert.deepEqual(h.seeks, [70]);
  assert.equal(h.state.phase, "playing");
});

test("a stream that ends again at the same place is over, one that got further is not", async () => {
  const h = await playingAt(70);
  h.ended();
  await settled();
  h.loaded();
  h.state.currentTime = 71;
  h.ended();
  assert.deepEqual(h.nexts, [spotify.id]);
  const further = await playingAt(70);
  for (const position of [70, 110]) {
    further.state.currentTime = position;
    further.ended();
    await settled();
    further.loaded();
  }
  assert.deepEqual(further.nexts, []);
  assert.deepEqual(further.seeks, [70, 110]);
});

test("a song that ends at its end goes on to the next, also after a jump to its last seconds", async () => {
  const h = await playingAt(172);
  h.ended();
  assert.deepEqual(h.nexts, [spotify.id]);
  const jumped = await playingAt(30);
  jumped.sought(178);
  jumped.ended();
  assert.deepEqual(jumped.nexts, [spotify.id]);
  const file = await playingAt(70, { ...spotify, connectorId: "local" });
  file.ended();
  assert.deepEqual(file.nexts, [spotify.id]);
});

// BUG 383: a song twice in a playlist sent playback back to its first place, for ever.
test("a song that is in the list twice is in the queue once", async () => {
  const h = fixture();
  const second = { ...spotify, id: "spotify:track:two" };
  const third = { ...spotify, id: "spotify:track:three" };
  await h.play(second, [spotify, second, { ...spotify }, third, { ...second }]);
  assert.deepEqual(
    h.state.queue.map((track) => track.id),
    [spotify.id, second.id, third.id],
  );
  assert.equal(h.state.queueIndex, 1);
  // The next page of a long playlist, or a changed order.
  h.setQueue([...h.state.queue, { ...spotify }, { ...third }]);
  assert.equal(h.state.queue.length, 3);
  assert.equal(h.state.queueIndex, 1);
  // A queue kept from before, its place counted with the double in it.
  const kept = [spotify, { ...spotify }, second, third];
  const snapshot = { index: 2, position: 0, manual: [], playlistSeeds: null, transport: {} };
  await h.play(second, kept, undefined, false, false, false, undefined, false, snapshot as never);
  assert.equal(h.state.queue.length, 3);
  assert.equal(h.state.queueIndex, 1);
  snapshot.index = 3;
  await h.play(third, kept, undefined, false, false, false, undefined, false, snapshot as never);
  assert.equal(h.state.queue[h.state.queueIndex]?.id, third.id);
});

// BUG 382: a song still loading started over the film.
test("a film stops a song that is still loading, and Play loads it again", async () => {
  let found!: (tracks: MusicTrack[]) => void;
  const h = fixture(false, undefined, "youtube", () => new Promise((resolve) => (found = resolve)));
  const pending = h.play(spotify);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.state.phase, "resolving");
  h.pauseForFilm();
  assert.equal(h.state.phase, "paused");
  assert.ok(h.commands.includes("music_engine_stop"));
  found([{ ...spotify, id: "yt:one", connectorId: "youtube" }]);
  await pending;
  assert.equal(h.attempts.length, 0);
  // What the player still had to say about it changes nothing.
  h.loaded();
  assert.equal(h.state.phase, "paused");
  h.toggle();
  await new Promise((resolve) => setImmediate(resolve));
  found([{ ...spotify, id: "yt:one", connectorId: "youtube" }]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.attempts.length, 1);
});
