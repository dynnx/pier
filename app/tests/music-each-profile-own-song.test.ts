import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

type Track = { id: string; connectorId: string; title: string; artist: string };
const song = (id: string): Track & Record<string, unknown> => ({
  id,
  connectorId: "youtube",
  title: `Song ${id}`,
  artist: "Somebody",
  artwork: "",
  durationSeconds: 200,
  durationLabel: "3:20",
});

/** As much of IndexedDB as one store with get, put and delete needs. */
const rows = new Map<string, unknown>();
const later = <T>(result: T) => {
  const request: { result: T; onsuccess?: () => void } = { result };
  queueMicrotask(() => request.onsuccess?.());
  return request;
};
const store = {
  get: (key: string) => later(structuredClone(rows.get(key))),
  put: (value: unknown, key: string) => void rows.set(key, structuredClone(value)),
  delete: (key: string) => void rows.delete(key),
};
const db = { transaction: () => ({ objectStore: () => store }) };
Object.assign(globalThis, { indexedDB: { open: () => later(db) } });

const calls: string[] = [];
let opening = false;
const opened: Array<() => void> = [];
const libraries: Record<string, Track[]> = {};
Object.assign(window, {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: { profile?: string | null }) => {
      calls.push(command);
      if (command === "music_db_init")
        return {
          queue: libraries[args?.profile ?? "parent"] ?? [],
          recents: args?.profile === "child" ? (libraries.child ?? []) : [],
          likedIds: [],
          likedTracks: [],
        };
      // The engine is still busy opening the song.
      return opening ? new Promise<void>((resolve) => opened.push(resolve)) : undefined;
    },
  },
});

function useProfile(id: string) {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId: id,
      profiles: [{ id: "parent", isPrimary: true }, { id: "child" }],
    }),
  );
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

useProfile("parent");
libraries.parent = [song("p1"), song("p2")];
const at = (track: Track, position: number, extra = {}) =>
  JSON.stringify({ key: `youtube:${track.id}`, track, position, savedAt: 5, ...extra });
localStorage.setItem("harbor.music.session.v1", at(song("p2"), 40));

const player = await import("../src/lib/music/player.ts");
const shown = () => {
  const { current, currentTime, queue } = player.getMusicState();
  return [current?.id, currentTime, queue.map((track) => track.id)];
};

test("a paused song stays with the profile that played it, and waits for it there", async () => {
  await player.initializeMusic();
  await settle();
  assert.deepEqual(shown(), ["p2", 40, ["p1", "p2"]], "saved by an older version");

  useProfile("child");
  player.resetMusicForProfile();
  await settle();
  assert.deepEqual(shown(), [undefined, 0, []], "the parent's song is not the child's");

  libraries.child = [song("c1")];
  useProfile("parent");
  player.resetMusicForProfile();
  await settle();
  assert.deepEqual(shown(), ["p2", 40, ["p1", "p2"]]);

  useProfile("child");
  player.resetMusicForProfile();
  await settle();
  assert.deepEqual(shown(), ["c1", 0, ["c1"]]);

  useProfile("parent");
  player.resetMusicForProfile();
  await settle();
  assert.deepEqual(shown(), ["p2", 40, ["p1", "p2"]], "also after the child had a song");
});

test("a song that is playing goes on, and can still be stopped", async () => {
  opening = true;
  const playing = player.playMusic(song("p1") as never, [song("p1"), song("p2")] as never);
  await settle();
  assert.equal(player.getMusicState().current?.id, "p1");
  assert.equal(player.getMusicState().phase, "resolving");
  useProfile("child");
  calls.length = 0;
  player.resetMusicForProfile();
  await settle();
  assert.equal(shown()[0], "p1");
  assert.ok(!calls.includes("music_engine_stop"));
  opening = false;
  for (const done of opened) done();
  await playing.catch(() => {});
});

test("closing the player on one profile leaves the other's paused song there (BUG 170)", async () => {
  const to = async (id: string) => {
    useProfile(id);
    player.resetMusicForProfile();
    await settle();
  };
  const listen = async (track: Track, list: Track[]) => {
    await player.playMusic(track as never, list as never).catch(() => {});
    await settle();
  };
  libraries.child = [song("c1")];
  await player.closeMusicPlayer();
  await to("parent");
  localStorage.setItem("harbor.music.session.v1", "null");
  rows.set("profile:parent", { ...JSON.parse(at(song("p2"), 40)), profile: "parent" });
  await to("child");
  await to("parent");
  assert.deepEqual(shown().slice(0, 2), ["p2", 40]);

  await to("child");
  await listen(song("c1"), libraries.child);
  await player.closeMusicPlayer();
  await to("parent");
  assert.deepEqual(shown().slice(0, 2), ["p2", 40], "the parent closed nothing");
  await to("child");
  assert.equal(shown()[0], undefined, "the child did");

  await listen(song("c1"), libraries.child);
  await player.closeMusicPlayer();
  await to("parent");
  await player.closeMusicPlayer();
  await listen(song("p1"), libraries.parent);
  await player.closeMusicPlayer();
  await to("child");
  assert.equal(shown()[0], undefined, "still closed after the parent played something");

  localStorage.setItem("harbor.music.player.closed.v1", "1");
  await to("parent");
  assert.equal(shown()[0], undefined, "closed in an older version, which knew no profiles");
});

test("another Nuvio profile gets its own songs at once, not those of the first (BUG 672)", async () => {
  const { ACCOUNT_PROVIDER_KEY, NUVIO_STATE_KEY } = await import("../src/lib/active-profile-id.ts");
  const nuvio = async (slot: number) => {
    localStorage.setItem(NUVIO_STATE_KEY, JSON.stringify({ activeProfileIndex: slot }));
    player.resetMusicForProfile();
    await settle();
  };
  await player.closeMusicPlayer();
  localStorage.removeItem("harbor.music.player.closed.v1");
  localStorage.setItem("harbor.music.session.v1", "null");
  rows.clear();
  useProfile("parent");
  localStorage.setItem(ACCOUNT_PROVIDER_KEY, "nuvio");
  libraries.parent = [song("s1")];
  const names: (string | null | undefined)[] = [];
  const { invoke } = window.__TAURI_INTERNALS__;
  window.__TAURI_INTERNALS__.invoke = (command, args) => {
    if (command === "music_db_init") names.push(args?.profile);
    return invoke(command, args);
  };
  await nuvio(1);
  names.length = 0;
  await nuvio(2);
  assert.equal(names.length, 1, "the library is opened again");
  assert.notEqual(names[0], null, "and it is not the first one's");
  await nuvio(2);
  assert.equal(names.length, 1, "the same profile stays as it is");
  await nuvio(1);
  assert.deepEqual(names.slice(1), [null]);

  // The song one of them paused waits for that one alone.
  rows.set("profile:parent", { ...JSON.parse(at(song("s1"), 40)), profile: "parent" });
  await nuvio(2);
  assert.notEqual(shown()[1], 40);
  await nuvio(1);
  assert.deepEqual(shown().slice(0, 2), ["s1", 40]);
  localStorage.removeItem(ACCOUNT_PROVIDER_KEY);
});
