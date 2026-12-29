import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test from "node:test";
import type { Meta } from "../src/lib/cinemeta";

const { videosForMarks } = await import("../src/lib/stremio-marks");
const { encodeWatchedEpisodes } = await import("../src/lib/stremio-watched");
type Videos = NonNullable<Meta["videos"]>;

const long = Array.from({ length: 1500 }, (_, i) => ({
  id: `tt0388629:${1 + Math.floor(i / 50)}:${1 + (i % 50)}`,
  season: 1 + Math.floor(i / 50),
  episode: 1 + (i % 50),
  released: new Date(Date.UTC(2000, 0, 1 + i * 7)).toISOString(),
  name: `Episode ${i}`,
})) as unknown as Videos;

test("marks waiting for a show of 1,500 episodes stay small", () => {
  const size = JSON.stringify(videosForMarks(long)).length;
  assert.ok(size < 90_000, `${size} characters`);
});

test("the short list counts the same as the full one, also with two videos for one episode", async () => {
  const twice = [
    { id: "b", season: 1, episode: 2, released: "2021-05-01T00:00:00.000Z" },
    { id: "special", season: 0, episode: 1, released: "2020-01-01T00:00:00.000Z" },
    { id: "a", season: 1, episode: 2, released: "2021-01-01T00:00:00.000Z" },
    { id: "one", season: 1, episode: 1, firstAired: "2020-12-01T00:00:00.000Z" },
    { id: "loose", released: "2020-12-01T00:00:00.000Z" },
  ] as unknown as Videos;
  for (const [videos, keys] of [
    [twice, ["1:1", "1:2"]],
    [[...long].reverse(), ["1:1", "7:49", "30:50"]],
  ] as Array<[Videos, string[]]>) {
    const stored = JSON.parse(JSON.stringify(videosForMarks(videos))) as Videos;
    const full = await encodeWatchedEpisodes(new Set(keys), videos);
    assert.equal(await encodeWatchedEpisodes(new Set(keys), stored), full);
  }
});
