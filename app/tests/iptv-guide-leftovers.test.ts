import assert from "node:assert/strict";
import test from "node:test";
import "./_indexeddb-stub.ts";

const saved = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    get length() {
      return saved.size;
    },
    key: (at: number) => [...saved.keys()][at] ?? null,
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  },
});
const stamp = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString().replace(/\D/g, "").slice(0, 14) + " +0000";
const GUIDE = `<tv><channel id="A&amp;E.us"><display-name>A&amp;E</display-name></channel>
<programme start="${stamp(-1)}" stop="${stamp(1)}" channel="A&amp;E.us"><title>Now</title></programme></tv>`;
let answer: () => Promise<Response> = async () => new Response(GUIDE);
globalThis.fetch = (() => answer()) as typeof fetch;

const { clearEpg, loadEpg } = await import("../src/lib/iptv/epg-store.ts");
const { purgePlaylistState } = await import("../src/lib/iptv/source-cleanup.ts");
const { readIptvCache, writeIptvCache } = await import("../src/lib/iptv/persistent-cache.ts");
const { epgProgramsForChannel } = await import("../src/lib/iptv/epg-resolver.ts");
const { parseM3u } = await import("../src/lib/iptv/m3u.ts");
const { nowOn } = await import("../src/views/live/hooks/use-epg.ts");
const { setEpgOverride } = await import("../src/lib/iptv/epg-map.ts");
const { writePlaylists } = await import("../src/lib/iptv/playlists-store.ts");

const rest = () => new Promise((done) => setTimeout(done, 20));
const onDisk = async (id: string) => (await readIptvCache("epg", id)) !== null;
const load = (playlistId: string) =>
  loadEpg({ playlistId, urls: [`https://guide.invalid/${playlistId}.xml`] });
const list = (id: string) => ({
  id,
  name: id,
  url: `https://list.invalid/${id}`,
  kind: "m3u" as const,
});

test("a removed list takes its guide off the disk (BUG 401)", async () => {
  writePlaylists([list("one"), list("two")]);
  const old = { sourceSignature: "x", savedAt: Date.now(), value: {} };
  await writeIptvCache("epg", "gone", old);
  await writeIptvCache("epg", "two", old);
  await writeIptvCache("playlist", "gone", old);
  await load("one");
  await rest();
  assert.equal(await onDisk("one"), true);
  assert.equal(await onDisk("two"), true, "a list that is still there keeps its guide");
  assert.equal(await onDisk("gone"), false, "left behind by an older version");
  assert.ok(await readIptvCache("playlist", "gone"), "only guides");
  purgePlaylistState("one");
  await rest();
  assert.equal(await onDisk("one"), false);
});

test("a guide still loading when its list is removed isn't saved afterwards (BUG 401)", async () => {
  let send = (_: Response) => {};
  answer = () => new Promise((done) => (send = done));
  const loading = load("late");
  await rest();
  purgePlaylistState("late");
  send(new Response(GUIDE));
  await loading;
  await rest();
  assert.equal(await onDisk("late"), false);
  answer = async () => new Response(GUIDE);
});

test("clearing the Live TV caches clears every guide", async () => {
  await load("two");
  await rest();
  clearEpg();
  await rest();
  assert.equal(await onDisk("two"), false);
});

test("a channel with & in its guide id has its programmes (BUG 498)", async () => {
  const guide = await load("three");
  const channel = { id: "three::1", name: "A&E", tvgId: "A&E.us", attrs: {} } as never;
  const titles = () => epgProgramsForChannel(channel, guide, new Map())?.map((p) => p.title);
  assert.deepEqual(titles(), ["Now"]);
  // Matched by hand before, when ids were kept as the file writes them.
  setEpgOverride("three::1", "A&amp;E.us");
  assert.deepEqual(titles(), ["Now"]);
});

test("a playlist that writes the id as the guide file does has it too (BUG 498)", async () => {
  const guide = await load("four");
  const [channel] = parseM3u(
    '#EXTM3U\n#EXTINF:-1 tvg-id="A&amp;E.us",Channel 7\nhttps://list.invalid/7.ts\n',
    "four",
  );
  assert.deepEqual(
    epgProgramsForChannel(channel, guide, new Map())?.map((p) => p.title),
    ["Now"],
  );
  assert.equal(nowOn(guide, channel.tvgId, Date.now()).current?.title, "Now");
  // An id that only looks like a sign leaves the list alone.
  assert.equal(nowOn(guide, "&#99999999;", Date.now()).current, null);
});
