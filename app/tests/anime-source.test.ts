import assert from "node:assert/strict";
import test from "node:test";
import { parseLanguages } from "../src/lib/streams/parser/parser-language";
import {
  fromPick,
  hasAudio,
  kindsOn,
  nextToTry,
  providerId,
  providersOf,
  sourceKind,
  streamMark,
} from "../src/lib/anime-source";
import type { ScoredStream } from "../src/lib/streams/types";

const stream = (s: Partial<ScoredStream>) =>
  ({ addonId: "one", addonName: "One", addonUrl: "https://one.test/key-1234/manifest.json", resolution: "1080p", ...s }) as ScoredStream;
const online = (name: string, title = "a", more: Partial<ScoredStream> = {}) =>
  stream({ name, title, url: `https://cdn.test/${name}/${title}.m3u8`, ...more });

test("a size in GB is not read as Great Britain", () => {
  assert.deepEqual(parseLanguages("Show S01E03 1080p JP / 1.4 GB"), parseLanguages("Show S01E03 1080p JP"));
  assert.deepEqual(parseLanguages("Show 1.4 GB / JP"), parseLanguages("Show JP"));
});

test("a real country pair is still read", () => {
  assert.ok(parseLanguages("Show S01E03 1080p GB / JP").length >= 2);
});

test("sources keep the chosen order, and a switched off one is left out", () => {
  const order = ["online", "local", "torrents"] as const;
  assert.deepEqual(kindsOn({ animeSourceOrder: [...order], animeSourcesOff: ["local"] }), ["online", "torrents"]);
});

test("a source missing from a saved order is added at its end", () => {
  assert.equal(kindsOn({ animeSourceOrder: ["online"], animeSourcesOff: [] }).length, 3);
});

test("a stream with a torrent hash counts as a torrent, a plain link as online", () => {
  assert.equal(sourceKind({ infoHash: "a".repeat(40), url: undefined }), "torrents");
  assert.equal(sourceKind({ infoHash: undefined, url: "https://example.com/a.m3u8" }), "online");
});

test("a file with both voices answers to Sub and to Dub", () => {
  const both = { audioLanguages: ["Japanese", "English"] };
  assert.ok(hasAudio(both, "sub") && hasAudio(both, "dub"));
});

test("the server menu names who has the episode, with servers only where there are several", () => {
  const list = providersOf([
    online("Server 1 1080p"),
    online("Server 2 720p", "a", { resolution: "720p" }),
    online("Server 1 720p", "b"),
    stream({ addonId: "two", addonName: "Two", infoHash: "a".repeat(40), name: "x" }),
    stream({ addonId: "two", addonName: "Two", infoHash: "b".repeat(40), name: "y" }),
  ]);
  assert.deepEqual(
    list.map((p) => [p.name, p.servers.map((x) => x.name)]),
    [
      ["One", ["Server 1", "Server 2"]],
      ["Two", []],
    ],
  );
  assert.deepEqual(providersOf([]), []);
});

test("one provider installed twice with other settings is two entries", () => {
  const a = online("S");
  const b = online("S", "a", { addonUrl: "https://one.test/key-5678/manifest.json" });
  const list = providersOf([a, b]);
  assert.deepEqual(list.map((p) => p.name), ["One", "One 2"]);
  assert.ok(fromPick(a, list[0]) && !fromPick(b, list[0]));
});

test("a saved choice never holds the provider's address or key", () => {
  assert.doesNotMatch(providerId(online("S")), /key-1234|https?:/);
});

test("the next one to try is on another server first, and each comes once", () => {
  const all = [online("A", "1"), online("A", "2"), online("B", "1")];
  const tried = new Set([streamMark(all[0])]);
  const seen: string[] = [];
  for (let next = nextToTry(all, tried); next; next = nextToTry(all, tried)) {
    seen.push(`${next.name}${next.title}`);
    tried.add(streamMark(next));
  }
  assert.deepEqual(seen, ["B1", "A2"]);
});
