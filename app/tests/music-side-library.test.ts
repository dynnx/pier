import assert from "node:assert/strict";
import test from "node:test";
import { filterSideEntries, sideEntries } from "../src/lib/music/side-library.ts";

const words = { playlist: "Playlist", album: "Album", artist: "Artist" };
const album = {
  kind: "album",
  id: "a1",
  connectorId: "applemusic",
  title: "Deep End",
  artist: "Coral Avenue",
  artwork: null,
};
const entries = sideEntries({
  pinned: [{ key: "liked", kind: "liked", name: "Liked songs", note: "3 tracks", artwork: [] }],
  own: [
    {
      key: "playlist:1",
      kind: "playlist",
      id: "1",
      name: "Late train home",
      count: 0,
      artwork: [],
    },
  ],
  spotify: [{ id: "p1", connectorId: "spotify", name: "Rainy kitchen", artwork: [] }],
  rows: [{ items: [album, album, { kind: "track", id: "t" }] }],
  words,
} as never);

test("one list: pinned, own, Spotify, then saved, each once and without songs", () => {
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ["Liked songs", "Late train home", "Rainy kitchen", "Deep End"],
  );
  assert.equal(entries[1].note, "Playlist");
  assert.equal(entries[3].note, "Album · Coral Avenue");
});

test("the filters and the search narrow it", () => {
  const names = (...args: [never, string]) =>
    filterSideEntries(entries, ...args).map((entry) => entry.name);
  assert.deepEqual(names("playlists" as never, ""), [
    "Liked songs",
    "Late train home",
    "Rainy kitchen",
  ]);
  assert.deepEqual(names("albums" as never, ""), ["Deep End"]);
  assert.deepEqual(names("all" as never, " CORAL "), ["Deep End"]);
  assert.deepEqual(names("artists" as never, ""), []);
});
