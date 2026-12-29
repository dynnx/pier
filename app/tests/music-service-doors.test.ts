import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import type { MusicPlaybackOrigin } from "../src/lib/music/playback-origin";
import type { MusicCatalogRow, MusicTrack } from "../src/lib/music/types";

const { resumeTrack, serviceDoor } = await import("../src/lib/music/service-doors.ts");
const { getServiceLast, noteServicePlayback, parseServiceLast, serviceLastOf } = await import(
  "../src/lib/music/service-last.ts"
);

const track = (n: number, connectorId = "spotify"): MusicTrack => ({
  id: `${connectorId}:track:${n}`,
  connectorId,
  title: `Song ${n}`,
  artist: "Nobody",
  artwork: `https://art.test/${n % 3}.jpg`,
  durationSeconds: 180,
  durationLabel: "3:00",
});
const list = (id: string, name: string, trackCount?: number) =>
  ({
    kind: "playlist",
    id,
    connectorId: "spotify",
    name,
    artwork: ["https://art.test/l.jpg"],
    trackCount,
  }) as const;
const album = (n: number) =>
  ({
    kind: "album",
    id: `applemusic:album:${n}`,
    connectorId: "applemusic",
    title: `Album ${n}`,
    artist: "Nobody",
    artwork: `https://art.test/a${n}.jpg`,
  }) as const;
const row = (id: string, items: MusicCatalogRow["items"]): MusicCatalogRow => ({
  id,
  title: id,
  titleLiteral: true,
  layout: "covers",
  source: id.split(":")[0],
  items,
});
const queue = Array.from({ length: 41 }, (_, n) => track(n + 1));
const EVENING = list("spotify:playlist:evening", "Evening drive", 41);
const from: MusicPlaybackOrigin = {
  kind: "spotify",
  id: EVENING.id,
  name: EVENING.name,
  collection: "playlist",
  nextOffset: null,
};
const on = { status: "connected" } as const;
const lists = [row("spotify:home:playlists", [list("spotify:playlist:a", "A", 3), EVENING])];
const playing = (index: number) => ({
  phase: "playing" as const,
  current: queue[index],
  queue,
  queueIndex: index,
});

test("the box goes on with the list that was played last, at its song", () => {
  const last = serviceLastOf(playing(8), from, false)!;
  const door = serviceDoor("spotify", on, lists, "ready", last, "Liked");
  assert.ok(door?.state === "ready");
  assert.equal(door.item, EVENING);
  assert.deepEqual([door.why, door.songs, door.stoppedAt], ["last", 41, 9]);
  assert.equal(door.behind?.id, "spotify:playlist:a");
});

test("a shuffled list has no place to name, and its first song is no place either", () => {
  for (const last of [
    serviceLastOf(playing(8), from, true)!,
    serviceLastOf(playing(0), from, false)!,
  ]) {
    const door = serviceDoor("spotify", on, lists, "ready", last, "Liked");
    assert.equal(door?.state === "ready" && door.stoppedAt, null);
  }
});

test("a list that got shorter does not name a song it no longer has", () => {
  const last = serviceLastOf(playing(30), from, false)!;
  const short = [row("spotify:home:playlists", [{ ...EVENING, trackCount: 12 }])];
  const door = serviceDoor("spotify", on, short, "ready", last, "Liked");
  assert.equal(door?.state === "ready" && door.stoppedAt, null);
});

test("without internet the last list stays; with nothing known the box says so", () => {
  const last = serviceLastOf(playing(8), from, false)!;
  const kept = serviceDoor("spotify", on, [], "error", last, "Liked");
  assert.ok(kept?.state === "ready");
  assert.equal(kept.item.kind === "playlist" && kept.item.name, "Evening drive");
  assert.equal(serviceDoor("spotify", on, [], "error", undefined, "Liked")?.state, "error");
  assert.equal(serviceDoor("spotify", on, [], "loading", undefined, "Liked")?.state, "loading");
  assert.equal(serviceDoor("spotify", on, [], "ready", undefined, "Liked")?.state, "empty");
});

test("nothing played yet: the first list, the liked songs, or the newest album", () => {
  const spotify = serviceDoor("spotify", on, lists, "ready", undefined, "Liked");
  assert.ok(spotify?.state === "ready");
  assert.deepEqual([spotify.item.id, spotify.why], ["spotify:playlist:a", "list"]);
  const saved = [row("spotify:home:saved-tracks", [{ kind: "track", ...track(1) }])];
  const liked = serviceDoor("spotify", on, saved, "ready", undefined, "Liked");
  assert.ok(liked?.state === "ready");
  assert.deepEqual([liked.item.id, liked.why], ["spotify:liked", "liked"]);
  const apple = serviceDoor(
    "applemusic",
    on,
    [
      row("applemusic:playlists", [{ ...EVENING, connectorId: "applemusic" }]),
      row("applemusic:albums", [album(1), album(2)]),
    ],
    "ready",
    undefined,
    "Liked",
  );
  assert.ok(apple?.state === "ready");
  assert.deepEqual([apple.item.id, apple.why], [album(1).id, "album"]);
});

test("a service that cannot be had here has no box, one that is signed out asks", () => {
  assert.equal(serviceDoor("applemusic", undefined, [], "ready", undefined, "Liked"), null);
  assert.equal(
    serviceDoor("applemusic", { status: "unavailable" }, [], "ready", undefined, "Liked"),
    null,
  );
  assert.equal(
    serviceDoor("spotify", { status: "disconnected" }, [], "ready", undefined, "Liked")?.state,
    "off",
  );
  assert.equal(
    serviceDoor("spotify", { status: "error" }, lists, "ready", undefined, "Liked")?.state,
    "signin",
  );
});

test("Play finds the same song after the list has moved, or starts over", () => {
  const last = serviceLastOf(playing(8), from, false)!;
  const moved = [track(99), ...queue];
  assert.equal(resumeTrack(moved, last, EVENING), queue[8]);
  assert.equal(resumeTrack([track(99)], last, EVENING)?.id, track(99).id);
  assert.equal(resumeTrack(queue, last, list("other", "Other")), queue[0]);
  assert.equal(resumeTrack([], last, EVENING), undefined);
});

test("only lists and albums of the two services are noted, one for each", () => {
  noteServicePlayback(playing(2), { kind: "library", id: "liked", name: "Saved" }, false);
  noteServicePlayback({ ...playing(2), phase: "paused" }, from, false);
  assert.deepEqual(getServiceLast(), []);
  noteServicePlayback(playing(2), from, false);
  const held = getServiceLast();
  noteServicePlayback(playing(2), from, false);
  assert.equal(getServiceLast(), held, "the same song again writes nothing");
  noteServicePlayback(
    { ...playing(0), current: track(1, "applemusic") },
    { kind: "catalog", id: "x", name: "Album 1", item: album(1) },
    false,
  );
  noteServicePlayback(playing(5), from, false);
  assert.deepEqual(
    getServiceLast().map((entry) => [entry.service, entry.index]),
    [
      ["spotify", 5],
      ["applemusic", 0],
    ],
  );
});

test("a list that is not read to the end has no song count of its own", () => {
  assert.equal(serviceLastOf(playing(1), { ...from, nextOffset: 41 }, false)?.total, null);
});

test("a damaged note is left out instead of breaking the page", () => {
  const good = serviceLastOf(playing(8), from, false)!;
  assert.deepEqual(parseServiceLast(null), []);
  assert.deepEqual(
    parseServiceLast([null, 3, { service: "spotify" }, { ...good, item: {} }, good, good]),
    [good],
  );
  assert.equal(parseServiceLast([{ ...good, index: "x", total: -2 }])[0].index, null);
});
