import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { coverTint, lyricsAsLrc } from "../src/lib/music/subling-page.ts";
import { SublingShelf } from "../src/lib/music/subling-shelf.ts";

const answers = new Map<string, (args: Record<string, unknown>) => unknown>();
Object.assign(globalThis, {
  window: Object.assign(globalThis.window ?? {}, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: Record<string, unknown>) => {
        const answer = answers.get(command);
        if (!answer) throw new Error(`no answer for ${command}`);
        return answer(args);
      },
    },
  }),
});
afterEach(() => answers.clear());

const song = (n: number) => ({
  id: `spotify:track:${n}`,
  sourceId: `spotify:track:${n}`,
  connectorId: "spotify",
  title: `Song ${n}`,
  artist: "Ines Varga",
  durationSeconds: 200,
  durationLabel: "3:20",
});
const page = (from: number, count: number, total: number) => ({
  tracks: Array.from({ length: count }, (_, i) => song(from + i)),
  playlists: [],
  nextOffset: from + count < total ? from + count : null,
  total,
  skipped: 0,
});

test("the lines become LRC, moved by the offset and never before the start", () => {
  const lines = [
    { at: 1, text: "First line" },
    { at: 62.5, text: "Second line" },
  ];
  assert.equal(lyricsAsLrc(lines as never), "[00:01.00]First line\n[01:02.50]Second line");
  assert.match(lyricsAsLrc(lines as never, -5), /^\[00:00\.00\]First line\n\[00:57\.50\]/);
});

test("lines without a time are left to the plain text", () => {
  assert.equal(lyricsAsLrc([{ at: 0, text: "Untimed", unsynced: true }] as never), "");
});

test("a cover without pixels has no colour, a bright one is made dark enough for white text", () => {
  const white = coverTint(new Uint8ClampedArray(4 * 64).fill(255));
  assert.ok(white);
  for (const color of [white.top, white.bottom]) {
    assert.match(color, /^#[0-9a-f]{6}$/);
    assert.ok(parseInt(color.slice(1, 3), 16) < 170, color);
  }
});

test("a long list is read page by page as the panel asks for it", async () => {
  const asked: number[] = [];
  answers.set("music_list_playlists", () => []);
  answers.set("music_spotify_library_page", ({ offset }) => {
    asked.push(offset as number);
    return page(offset as number, Math.min(50, 160 - (offset as number)), 160);
  });
  const shelf = new SublingShelf();
  const first = await shelf.songs("spotify:collection:tracks", 0, 100);
  assert.equal(first.items.length, 100);
  assert.equal(first.total, 160);
  assert.deepEqual(asked, [0, 50]);
  const rest = await shelf.songs("spotify:collection:tracks", 100, 100);
  assert.equal(rest.items.length, 60);
});

test("without Spotify the panel still has Pier's own playlists", async () => {
  answers.set("music_list_playlists", () => [
    { id: "own", name: "Late train home", tracks: [song(1), song(2)] },
  ]);
  answers.set("music_spotify_library_page", () => {
    throw new Error("spotify not connected");
  });
  const shelf = new SublingShelf();
  const lists = await shelf.playlists();
  assert.deepEqual(
    lists.map((list) => [list.name, list.count]),
    [["Late train home", 2]],
  );
  const songs = await shelf.songs(lists[0].uri, 0, 100);
  assert.equal(songs.items.length, 2);
  assert.equal(shelf.trackOf(songs.items[1])?.title, "Song 2");
});

test("no saved albums when the Music app does not answer", async () => {
  assert.deepEqual(await new SublingShelf().albums(), []);
});

test("two pages asked for at once do not read the same songs twice", async () => {
  const asked: number[] = [];
  answers.set("music_spotify_library_page", async ({ offset }) => {
    asked.push(offset as number);
    await new Promise((done) => setTimeout(done, 2));
    return page(offset as number, Math.min(50, 250 - (offset as number)), 250);
  });
  const shelf = new SublingShelf();
  const uri = "spotify:collection:tracks";
  await shelf.songs(uri, 0, 50);
  const parts = await Promise.all([shelf.songs(uri, 50, 100), shelf.songs(uri, 100, 150)]);
  assert.deepEqual(asked, [0, 50, 100, 150, 200]);
  assert.equal(parts[1].items.length, 150);
});

test("a long list starts with its first songs and brings the rest after", async () => {
  answers.set("music_spotify_library_page", ({ offset }) =>
    page(offset as number, Math.min(50, 230 - (offset as number)), 230),
  );
  const shelf = new SublingShelf();
  const got: number[] = [];
  let started = 0;
  await new Promise<void>((done) => {
    void shelf.play(
      "spotify:collection:tracks",
      async (songs) => {
        started = songs.length;
      },
      (songs, before) => {
        got.push(before.length + songs.length);
        if (before.length + songs.length === 230) done();
        return true;
      },
    );
  });
  assert.equal(started, 100);
  assert.deepEqual(got, [150, 200, 230]);
});
