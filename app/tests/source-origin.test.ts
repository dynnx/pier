import assert from "node:assert/strict";
import test from "node:test";
import { fromPick, providersOf, serverName } from "../src/lib/anime-source";
import { ADDON_SAMPLES } from "../src/lib/streams/__fixtures__/addon-samples";
import { sourceKind } from "../src/lib/streams/source-kinds";
import { originOf, type Said } from "../src/lib/streams/source-origin";
import { wordsOf } from "../src/lib/streams/source-name";
import type { ScoredStream } from "../src/lib/streams/types";

const GB = 1024 ** 3;
const link = "https://proxy.test/play/abc";
const origin = (s: Said) => originOf(s);

test("the case that was seen: only two pictures as a name, a large remux over a proxy", () => {
  const s = {
    addonId: "mix.one",
    addonName: "Mixed Shelf | Hosted",
    name: "✨ 🎟️",
    description: "Harbour Lights 1990 2160p UHD BluRay REMUX MULTi VFF",
    url: link,
    size: 56.19 * GB,
    behaviorHints: { filename: "Harbour.Lights.1990.MULTi.2160p.REMUX.mkv", videoSize: 56.19 * GB },
  };
  assert.equal(sourceKind(s), "torrents");
  assert.equal(sourceKind({ ...s, name: "✨ 🎫" }), "torrents");
  // Without any mark it still never counts as online, only as not stated.
  assert.equal(origin({ ...s, name: "✨" }), "unsure");
  assert.equal(origin({ ...s, name: "✨", description: "4K", behaviorHints: {} }), "unsure");
});

test("a torrent through debrid is a torrent, however it is said", () => {
  const cases: Said[] = [
    { infoHash: "a".repeat(40) },
    { url: "magnet:?xt=urn:btih:" + "a".repeat(40) },
    { url: link, sources: ["tracker:udp://t.test:80"] },
    { url: "https://box.torbox.app/api/play/1" },
    { url: "https://12.download.real-debrid.com/d/X/file.mkv" },
    { url: "https://addon.test/resolve/realdebrid/x/1/file.mkv" },
    { url: link, name: "[RD+] Shelf 1080p" },
    { url: link, name: "[TB⚡] Shelf" },
    { url: link, name: "Shelf 🧲 TRB ⚡️ 2160p" },
    { url: link, name: "TorBox\n(Instant) (1080p)" },
    { url: link, behaviorHints: { bingeGroup: "shelf|realdebrid|true|1080p" } },
    { url: link, bingeGroup: "comet|torbox|hash" },
    { url: link, title: "Harbour Lights\n👤 42 💾 2 GB" },
    { url: link, description: "Size: 4 GB | Type: Torrent | Seeders: 432" },
    { url: link, seeders: 12 },
    { url: link, description: "Premiumize" },
    { url: link, description: "Offcloud ready" },
    { url: link, name: "⚡ Ready" },
  ];
  for (const s of cases) assert.equal(origin(s), "torrent", JSON.stringify(s));
});

test("usenet is its own thing and stands with the files, never under online", () => {
  for (const s of [
    { nzbUrl: "https://i.test/a.nzb" },
    { url: "https://members.easynews.com/dl/a.mkv" },
    { url: link, description: "Type: Usenet" },
    { url: link, behaviorHints: { bingeGroup: "shelf|usenet|1080p" } },
  ] as Said[]) {
    assert.equal(origin(s), "usenet", JSON.stringify(s));
    assert.equal(sourceKind(s), "torrents");
  }
});

test("a web stream or a player page is online", () => {
  for (const s of [
    { url: "https://cdn.test/a/master.m3u8", name: "Server 1 1080p" },
    { url: "https://cdn.test/a.mp4", name: "HD-1", title: "Episode 4 Sub" },
    { url: "https://cdn.test/a.mpd", name: "⚡ Fast server" },
    { externalUrl: "https://site.test/watch/1", name: "Watch on the site" },
    { ytId: "abc" },
    // A mixed add-on with a plain web stream.
    { url: "https://cdn.test/a/master.m3u8", addonName: "AIOStreams", name: "Server 2" },
  ] as Said[])
    assert.equal(origin(s), "online", JSON.stringify(s));
});

test("a plain link of a mixed add-on that says nothing is unsure, not online", () => {
  assert.equal(origin({ url: link, addonName: "AIOStreams", name: "1080p" }), "unsure");
  assert.equal(sourceKind({ url: link, addonName: "AIOStreams", name: "1080p" }), "torrents");
});

test("none of the known samples of torrent and usenet add-ons is online", () => {
  for (const { raw, note } of ADDON_SAMPLES) assert.equal(sourceKind(raw), "torrents", note);
});

test("what plays keeps the answer of the list it came from", () => {
  assert.equal(sourceKind({ origin: "online", url: link, size: 9 * GB }), "online");
  assert.equal(sourceKind({ origin: "torrent", url: "https://cdn.test/a.m3u8" }), "torrents");
});

test("pictures are dropped from a name, and a name of only pictures becomes the provider's", () => {
  assert.equal(wordsOf("✨ 🎟️"), "");
  assert.equal(wordsOf("🇺🇸 HD-1 ⚡"), "HD-1");
  assert.equal(wordsOf("Shelf | 🎫"), "Shelf");
  assert.equal(wordsOf("Полка 1"), "Полка 1");
  assert.equal(wordsOf("👨‍👩‍👧 Family"), "Family");
  const s = {
    addonId: "a",
    addonName: "Shelf | Hosted",
    name: "✨ 🎟️\n4K",
    url: "https://cdn.test/a.m3u8",
  };
  assert.equal(serverName(s), "Shelf | Hosted");
  // A choice that was saved under the pictures still finds it.
  assert.ok(fromPick(s, { id: "a", name: "Shelf | Hosted", server: "✨ 🎟️" }));
  assert.ok(fromPick(s, { id: "a", name: "Shelf | Hosted", server: "Shelf | Hosted" }));
});

test("one add-on can stand in both sections, each with its own results", () => {
  const of = (more: Partial<ScoredStream>) =>
    ({ addonId: "m", addonName: "Mixed Shelf", resolution: "1080p", ...more }) as ScoredStream;
  const all = [
    of({ name: "Web 1", url: "https://cdn.test/1.m3u8" }),
    of({ name: "Web 2", url: "https://cdn.test/2.m3u8" }),
    of({ name: "[RD+] File", url: link }),
  ];
  const [online, files] = (["online", "torrents"] as const).map((k) =>
    providersOf(all.filter((s) => sourceKind(s) === k)),
  );
  assert.deepEqual(
    online[0].servers.map((s) => s.name),
    ["Web 1", "Web 2"],
  );
  assert.equal(files.length, 1);
  assert.deepEqual(files[0].servers, []);
});
