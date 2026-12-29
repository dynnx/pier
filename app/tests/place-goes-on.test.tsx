// On the page of a title, while something plays: another tab, server or a press on "Try another"
// never stops it for nothing, and never takes what is switched off.
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { useState } from "react";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(window.HTMLElement.prototype, { scrollIntoView() {} });
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });
twoPeople("Pier");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { EpisodePlace } = await import("../src/views/detail/anime-source/episode-place.tsx");
const { setPickerCache, clearPickerCache } = await import("../src/lib/picker-cache.ts");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { providerId, setNowPlaying, SWAP_EVENT } = await import("../src/lib/anime-source.ts");
after(() => setTimeout(() => process.exit(), 100));

const SHOW = { id: "tt9900001", type: "series", name: "Kite Garden" };
const EPISODE = { season: 1, episode: 1, name: "One" };
type Found = Record<string, unknown> & { name: string };
const one = (name: string, more: object) =>
  ({
    ...{ name, title: `Kite Garden S01E01 1080p ${name}`, addonId: name, addonName: `By ${name}` },
    ...{ audioLanguages: [], resolution: "1080p", source: "Other", codec: "Other" },
    ...{ cached: {}, inLibrary: {}, ...more },
  }) as Found;
const torrent = (n: number, more = {}) =>
  one(`Torrent ${n}`, { infoHash: `a${n}`.padEnd(40, "0"), fileIdx: 0, ...more });
const online = (n: number) => one(`Web ${n}`, { url: `https://quiet.example/${n}.m3u8` });
const unsure = (n: number) =>
  one(`Unsure ${n}`, {
    url: `https://quiet.example/u${n}.mkv`,
    title: `Kite.Garden.S01E01.1080p.WEB-DL.x264-GRP${n}`,
  });
const FILE = { path: "/f/Kite 01.mkv", filename: "Kite 01.mkv", resolution: "1080p", size: 1 };
const NO_TORRENTS = { settings: { animeSourcesOff: ["torrents"] }, order: ["local", "online"] };

let kind: (k: string) => void;
let server: (s: Found) => void;
let view: ReturnType<typeof useView>;
let swaps: string[] = [];
window.addEventListener(SWAP_EVENT, ((e: CustomEvent) => {
  if (!("back" in e.detail)) swaps.push(e.detail.name);
}) as never);

type Options = {
  settings?: object;
  order?: string[];
  kind?: string;
  files?: object[];
  url?: string;
  who?: "Alex" | "Sam";
  addon?: boolean;
};
async function playing(now: Found, found: Found[], o: Options = {}) {
  twoPeople("Pier", { tmdbKey: "key", ...o.settings });
  swaps = [];
  clearPickerCache();
  clearAddonStreamCache();
  if (o.addon) await installFromUrl("https://films.example/manifest.json");
  const Page = () => {
    const [k, setK] = useState(o.kind ?? "all");
    const [pick, setPick] = useState<unknown>(null);
    view = useView();
    kind = setK;
    server = (s) => setPick({ id: providerId(s as never), name: s.addonName });
    return (
      <EpisodePlace
        kind={k as never}
        order={(o.order ?? ["torrents", "online"]) as never}
        season="1"
        meta={SHOW as never}
        episodes={[{ id: 1, number: 1, title: "One" }] as never}
        playOf={() => EPISODE}
        audio={null}
        pick={pick as never}
        onPick={setPick as never}
        anime={false}
        filesOf={() => (o.files ?? []) as never}
        progressFor={() => ({ ratio: 0, watched: false })}
      />
    );
  };
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <SettingsProfileBridge />
          <Page />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await open(o.who ?? "Alex");
  await act(async () => {
    if (found.length)
      setPickerCache(SHOW as never, EPISODE, { picker: { all: found }, rejected: [] } as never, "x");
    view.openPlayer({
      ...{ meta: SHOW, episode: EPISODE, title: "One", streamRef: now, pageDocked: true },
      url: o.url ?? "https://quiet.example/now.mkv",
    } as never);
    setNowPlaying(now as never);
  });
  await wait(50);
  return async () => {
    await act(async () => setNowPlaying(null));
    await close();
  };
}
const text = (): string => document.querySelector("[data-episode-place]")?.textContent ?? "";
const tryAnother = () =>
  act(async () =>
    [...document.querySelectorAll<HTMLElement>("button")]
      .find((b) => b.textContent === "Try another")
      ?.click(),
  );

const manifest = {
  ...{ id: "films.example", name: "Example", version: "1.0.0", catalogs: [] },
  ...{ types: ["series"], resources: ["stream"], idPrefixes: ["tt"] },
};
/** One provider, that has `streams` after `ms`. */
const answers = (streams: object[], ms = 0) => {
  globalThis.fetch = window.fetch = (async (input: unknown) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (hostname !== "films.example") return Response.json({}, { status: 404 });
    if (pathname.endsWith("/manifest.json")) return Response.json(manifest);
    await new Promise((done) => setTimeout(done, ms));
    return Response.json({ streams });
  }) as never;
};

test("Online with nothing online: what plays goes on, and the page says why", async () => {
  answers([]);
  const now = unsure(1);
  const close = await playing(now, [now, unsure(2)], { ...NO_TORRENTS, addon: true });
  await act(async () => kind("online"));
  assert.ok(view.player, "at once");
  await wait(1500);
  assert.ok(view.player, "after the search");
  assert.deepEqual(swaps, []);
  assert.match(text(), /None of your providers streams this episode online/);
  assert.doesNotMatch(text(), /Looking for/);
  await act(async () => kind("all"));
  await wait(50);
  assert.ok(view.player);
  assert.deepEqual(swaps, []);
  await close();
});

test("a file plays and Online is still to be searched: it goes on until a stream is there", async () => {
  answers([{ name: "Late", title: "Kite Garden S01E01 1080p", url: "https://films.example/1.m3u8" }], 700);
  const file = one("Kite 01.mkv", { addonId: "local", title: "Kite 01.mkv" });
  const own = { files: [FILE], order: ["local", "online"], url: FILE.path };
  const close = await playing(file, [], { ...NO_TORRENTS, ...own, addon: true });
  await act(async () => kind("online"));
  await wait(200);
  assert.ok(view.player);
  assert.deepEqual(swaps, []);
  assert.match(text(), /Looking for the best source/);
  await wait(2500);
  assert.ok(view.player);
  assert.deepEqual(swaps, ["Late"]);
  await close();
});

test("Local library without a file: what plays goes on", async () => {
  const now = unsure(1);
  const close = await playing(now, [], NO_TORRENTS);
  await act(async () => kind("local"));
  await wait(100);
  assert.ok(view.player);
  assert.deepEqual(swaps, []);
  await close();
});

test("Try another takes nothing that is switched off, though the list still has it", async () => {
  const now = unsure(1);
  const debrid = one("[RD+] Example", { url: "https://quiet.example/debrid.mkv" });
  for (const tab of ["online", "all"]) {
    let close = await playing(now, [now, torrent(9), debrid], { ...NO_TORRENTS, kind: tab });
    await tryAnother();
    assert.deepEqual(swaps, [], tab);
    await close();
    close = await playing(now, [now, torrent(9), debrid, unsure(2)], { ...NO_TORRENTS, kind: tab });
    await tryAnother();
    assert.deepEqual(swaps, ["Unsure 2"], tab);
    await close();
  }
});

test("Try another keeps to a child's limits, though the list was a grown-up's", async () => {
  const now = torrent(1, { resolution: "720p" });
  const large = torrent(2, { resolution: "4K" });
  const cinema = torrent(3, { resolution: "720p", source: "CAM" });
  const good = torrent(4, { resolution: "720p" });
  const settings = { streamMaxQuality: "720p", streamHideCinema: true };
  let close = await playing(now, [now, large, cinema, good], { settings, who: "Sam" });
  await tryAnother();
  assert.deepEqual(swaps, ["Torrent 4"]);
  await close();
  // Nothing else is allowed: what plays goes on. A soft limit that one keeps is no longer soft.
  close = await playing(now, [now, large, cinema], { settings, who: "Sam" });
  await tryAnother();
  assert.deepEqual(swaps, []);
  await close();
});

test("a child's saved filter counts for Try another too", async () => {
  const only = { id: "small", name: "Small", resolution: ["720p"] };
  const settings = { customStreamFilters: [only], activeStreamFilterId: "small" };
  const now = torrent(1, { resolution: "720p" });
  const close = await playing(now, [now, torrent(2)], { settings, who: "Sam" });
  await tryAnother();
  assert.deepEqual(swaps, []);
  await close();
});

test("on All a chosen server plays, whatever kind it is and whatever plays now", async () => {
  let now = torrent(1);
  let close = await playing(now, [torrent(2), now, online(3)]);
  await act(async () => server(online(3)));
  assert.deepEqual(swaps, ["Web 3"]);
  await close();

  now = online(3);
  close = await playing(now, [now, online(4), torrent(2)]);
  await act(async () => server(torrent(2)));
  assert.deepEqual(swaps, ["Torrent 2"]);
  await close();

  const file = one("Kite 01.mkv", { addonId: "local", title: "Kite 01.mkv" });
  const own = { files: [FILE], order: ["local", "torrents", "online"], url: FILE.path };
  close = await playing(file, [torrent(2), online(3)], own);
  await act(async () => server(online(3)));
  assert.deepEqual(swaps, ["Web 3"]);
  assert.doesNotMatch(text(), /Not on this device/);
  await close();
});

const FILM_FILE = one("Kite 01.mkv", { addonId: "local", title: "Kite 01.mkv" });
const OWN = { files: [FILE], order: ["local", "torrents", "online"], url: FILE.path };
const menu = () => document.querySelector<HTMLElement>("[data-server-menu]");

test("a file that plays under a name of its own still has the servers of its list", async () => {
  const close = await playing(FILM_FILE, [], OWN);
  assert.equal(menu(), null);
  const meta = { id: "local:9", type: "series", name: "Kite Garden" };
  await act(async () => {
    view.openPlayer({
      ...{ meta, episode: EPISODE, title: "One", streamRef: FILM_FILE, pageDocked: true },
      url: FILE.path,
    } as never);
    setPickerCache(meta as never, EPISODE, { picker: { all: [online(3)] }, rejected: [] } as never, "x");
  });
  await wait(50);
  assert.ok(menu(), "the menu is there");
  await close();
});

test("with this device chosen, a server plays this once and the choice stays", async () => {
  const close = await playing(FILM_FILE, [torrent(2), online(3)], { ...OWN, kind: "local" });
  assert.ok(menu(), "the menu is there");
  await act(async () => menu()!.click());
  const item = [...document.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")].find((b) =>
    b.textContent?.startsWith("By Web 3"),
  );
  assert.ok(item);
  await act(async () => item.click());
  assert.deepEqual(swaps, ["Web 3"]);
  assert.match(menu()!.textContent ?? "", /All of them/);
  await close();
});

test("the menu of servers grows with its words and cuts none of them", async () => {
  const now = online(3);
  const close = await playing(now, [now, online(4)]);
  await act(async () => menu()!.click());
  const box = document.querySelector<HTMLElement>("[data-popover-menu]");
  assert.equal(box?.style.width, "max-content");
  const hint = [...box!.querySelectorAll("span")].find((e) => e.textContent === "Playing" && /shrink-0/.test(e.className));
  assert.ok(hint);
  assert.doesNotMatch(hint.className, /truncate/);
  await close();
});
