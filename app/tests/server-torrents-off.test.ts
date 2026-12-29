// HARBOR_TORRENTS=0 on Pier Server: nothing goes out from the home's own address, all else plays on.
import assert from "node:assert/strict";
import test from "node:test";

Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: new URL("http://pier.test/"),
  __HARBOR_SERVER__: { version: "1.0.0", can: { torrents: false } },
});
const asked: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  asked.push(String(input instanceof Request ? input.url : input));
  return new Response("{}", { headers: { "content-type": "video/mp4" } });
}) as typeof fetch;

const { parseStream } = await import("../src/lib/streams/parser.ts");
const { resolveStream } = await import("../src/lib/streams/resolve.ts");
const { streamReason } = await import("../src/lib/source-reason.ts");
const { serverCan } = await import("../src/lib/server/info.ts");
const { directStreamAvailable, engineP2pEligible } = await import(
  "../src/lib/torrent/stremio-stream.ts"
);

const HASH = "a".repeat(40);
const row = (more: object) =>
  parseStream({ addonId: "made", addonName: "Made", title: "A.Film.2020.1080p.WEB.mkv", ...more } as never);
const torrent = row({ infoHash: HASH });
const link = "https://debrid.test/film.mkv";
const service = (calls: string[]) =>
  ({
    slug: "realdebrid",
    name: "Made-up debrid",
    playableUrl: async (magnet: string) => {
      calls.push(magnet);
      return { ok: true, data: { url: link, filesize: 4e9, filename: "A.Film.2020.1080p.WEB.mkv" } };
    },
  }) as never;
const never = () => new AbortController().signal;
const toTheEngine = () => asked.filter((url) => url.includes("/api/torrents"));

test("the switch is really off here", () => assert.equal(serverCan("torrents"), false));

test("a torrent plays through debrid", async () => {
  const calls: string[] = [];
  const got = await resolveStream(torrent, [service(calls)], never(), true);
  assert.deepEqual([got.ok, got.ok && got.via, got.ok && got.data.url], [true, "realdebrid", link]);
  assert.match(calls[0], new RegExp(HASH));
});

test("online links and ready debrid links play as they are", async () => {
  for (const stream of [row({ url: "https://online.test/film.mp4" }), row({ url: link, infoHash: HASH })]) {
    const got = await resolveStream(stream, [], never(), true);
    assert.deepEqual([got.ok, got.ok && got.data.url], [true, stream.url]);
  }
});

test("without debrid no torrent starts, not even when it is asked for", async () => {
  for (const forced of [false, true]) {
    const got = await resolveStream(torrent, [], never(), true, forced, undefined, true);
    assert.equal(got.ok, false);
  }
  assert.equal(directStreamAvailable(torrent), false);
  assert.equal(engineP2pEligible(torrent), false);
  assert.deepEqual(toTheEngine(), []);
});

test("a list with only torrents says why nothing plays, and nothing when debrid is linked", () => {
  const ask = (debrids: number, found: { torrents: number; online: number }) =>
    streamReason({ kind: "all", film: true, settings: {} as never, debrids, online: true, providers: 1, done: true, found });
  assert.deepEqual(ask(0, { torrents: 3, online: 0 }), {
    words: "In a browser, torrents play only through a debrid service.",
    fix: "debrid",
  });
  assert.equal(ask(1, { torrents: 3, online: 0 }), null);
  assert.equal(ask(0, { torrents: 3, online: 1 }), null);
});
