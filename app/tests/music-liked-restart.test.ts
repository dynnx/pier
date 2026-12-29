import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

type Track = Record<string, any>;

/** The song as an album page shows it, and as it plays: from another source, under another id. */
const onAlbum: Track = {
  id: "deezer:77",
  connectorId: "deezer",
  sourceId: "77",
  title: "Rain",
  artist: "Somebody",
  album: "Weather",
  artwork: "cover",
  durationSeconds: 200,
  durationLabel: "3:20",
};
const playing: Track = {
  ...onAlbum,
  id: "youtube:abcdefghijk",
  connectorId: "youtube",
  sourceId: "abcdefghijk",
  collectionOrigin: {
    id: "deezer:77",
    connectorId: "deezer",
    sourceId: "77",
    title: "Rain",
    artist: "Somebody",
  },
};

/** The saved songs on disk, one id at a time like store.rs keeps them. */
const disk = new Map<string, Track>();
Object.assign(window, {
  __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (command: string, args?: any) => {
      if (command === "music_db_init")
        return {
          queue: [],
          recents: [],
          likedIds: [...disk.keys()],
          likedTracks: [...disk.values()],
        };
      if (command === "music_set_liked") {
        // What the native side keeps of a song: no origin.
        const { collectionOrigin: _, ...kept } = args.track;
        if (args.liked) disk.set(args.track.id, kept);
        else disk.delete(args.track.id);
      }
      return undefined;
    },
  },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const player = await import("../src/lib/music/player.ts");
const { isMusicLiked } = await import("../src/lib/music/liked.ts");
const hearts = () =>
  [onAlbum, playing].map((track) => isMusicLiked(player.getMusicState().likedIds, track as never));
function useProfile(id: string) {
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({ activeId: id, profiles: [{ id: "a", isPrimary: true }, { id: "b" }] }),
  );
  player.resetMusicForProfile();
}
/** Forgets everything in memory and reads the disk again. */
async function restart() {
  useProfile("b");
  useProfile("a");
  await player.initializeMusic();
  await settle();
}
async function press(track: Track) {
  player.toggleMusicLiked(track as never);
  await settle();
}

test("a song liked on its album and unliked in the player stays unliked after a restart", async () => {
  disk.clear();
  await restart();
  await press(onAlbum);
  assert.deepEqual(hearts(), [true, true]);
  await press(playing);
  assert.deepEqual(hearts(), [false, false]);
  await restart();
  assert.deepEqual(hearts(), [false, false]);
  assert.equal(disk.size, 0);
});

test("a song liked while it plays keeps its heart on the album page after a restart", async () => {
  disk.clear();
  await restart();
  await press(playing);
  assert.deepEqual(hearts(), [true, true]);
  await restart();
  assert.deepEqual(hearts(), [true, true]);
  assert.equal(player.getMusicState().likedTracks.length, 1);
  assert.equal(disk.get("deezer:77")?.sourceId, "77");
  assert.equal(disk.get("deezer:77")?.connectorId, "deezer");
});

test("liked in the player and unliked on the album page, it is gone in both, now and later", async () => {
  disk.clear();
  await restart();
  await press(playing);
  await press(onAlbum);
  assert.deepEqual(hearts(), [false, false]);
  assert.equal(player.getMusicState().likedTracks.length, 0);
  await restart();
  assert.deepEqual(hearts(), [false, false]);
});

test("a like an older version saved under the played id goes with the song, and is not doubled", async () => {
  disk.clear();
  const { collectionOrigin: _, ...old } = playing;
  disk.set(old.id, old);
  await restart();
  await press(playing);
  assert.equal(disk.size, 0);
  disk.set(old.id, old);
  await restart();
  await press(onAlbum);
  await press(playing);
  assert.equal(disk.size, 0);
});
