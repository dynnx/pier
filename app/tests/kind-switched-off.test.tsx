// "Where titles play from": a kind that is switched off never plays, whichever way a title is started.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test, { after, beforeEach } from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";
import type { DownloadItem } from "../src/lib/download/downloads-store.ts";
import type { ActualPlayback } from "../src/lib/playback-history.ts";

Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 1,
    invoke: async (name: string) =>
      /exists|stat/.test(name) ? true : /size/.test(name) ? 5000 : null,
  },
});
Object.assign(document.createElement("canvas").constructor.prototype, {
  getContext: () => ({ fillRect() {} }),
});
window.HTMLElement.prototype.scrollIntoView = () => {};
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Watcher, IntersectionObserver: Watcher });

// Read once, when the app starts.
const saved = { id: "one", metaId: "tt0111161", title: "The Film", season: null, episode: null };
const kept = { ...saved, path: "/films/film.mkv", status: "done", startedAt: 1 } as DownloadItem;
localStorage.setItem("harbor.downloads.v1", JSON.stringify([kept]));

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { PlayPicker } = await import("../src/views/play-picker.tsx");
const { TitleSources } = await import("../src/views/detail/anime-source/title-sources.tsx");
const { LIST_EVENT, PLAY_HERE_EVENT } = await import("../src/lib/anime-source.ts");
const { installFromUrl } = await import("../src/lib/addon-store.ts");
const { clearPickerCache, peekPickerCache } = await import("../src/lib/picker-cache.ts");
const { clearAddonStreamCache } = await import("../src/lib/streams/addons.ts");
const { buildEpisodePipelineInput } = await import("../src/lib/streams/episode-pipeline-input.ts");
const { runPipeline } = await import("../src/lib/streams/pipeline.ts");
const { DEFAULT } = await import("../src/lib/settings/defaults.ts");
const playedAgain = await import("../src/lib/player/continue-playback.ts");
const { playedKindOff } = await import("../src/lib/streams/source-kinds.ts");

const HASH = "a".repeat(40);
const manifest = {
  ...{ id: "films.example", name: "Example", version: "1.0.0", catalogs: [] },
  ...{ types: ["movie", "series", "tv"], resources: ["stream"], idPrefixes: ["tt"] },
};
const hints = (name: string) => ({ filename: `The.Film.1994.1080p.${name}.mkv`, videoSize: 4e9 });
const row = (name: string, more: object) => ({
  ...{ name: "Example", title: `The.Film.1994.1080p.${name}`, behaviorHints: hints(name) },
  ...more,
});
// A torrent comes as a hash, as an address of a torrent server, or as a link debrid made of it.
const streams = [
  row("BluRay.x264-HASH", { infoHash: HASH }),
  row("BluRay.x264-SERVER", { url: `http://films.example:11470/${"b".repeat(40)}/0` }),
  row("BluRay.x264-DEBRID", { name: "[RD+] Example", url: "https://films.example/debrid.mkv" }),
  row("WEB-DL.x264-ONLINE", { url: "https://films.example/online.mkv" }),
];
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (hostname !== "films.example") return Response.json({}, { status: 404 });
  return Response.json(pathname.endsWith("/manifest.json") ? manifest : { streams });
}) as typeof fetch;

const NO_TORRENTS = { animeSourcesOff: ["torrents"] };
const NO_ONLINE = { animeSourcesOff: ["online"] };
type Kinds = "HASH" | "SERVER" | "DEBRID" | "ONLINE";
const names = (all: { title?: string | null }[] | undefined) =>
  (all ?? []).map((s) => s.title!.split("-").at(-1) as Kinds).sort();
const TORRENTS = ["DEBRID", "HASH", "SERVER"];
const EVERY = [...TORRENTS, "ONLINE"].sort();
const film = { id: "tt0111161", type: "movie", name: "The Film", releaseInfo: "1994" } as const;

beforeEach(() => {
  clearPickerCache();
  clearAddonStreamCache();
});
// The providers keep their clocks running.
after(() => setTimeout(() => process.exit(), 100));

async function search(settings: object, more: object = {}) {
  const input = buildEpisodePipelineInput({
    ...{ meta: film, episode: undefined, imdbId: film.id, streamIds: [film.id], debrids: [] },
    ...{ addons: [{ transportUrl: "https://films.example/manifest.json", manifest }] },
    ...{ settings: { ...DEFAULT, ...settings }, strictMode: false, filterDisabled: true },
    ...more,
  } as never);
  return runPipeline(input, new AbortController().signal);
}

test("a search leaves out what is switched off, however a torrent travels", async () => {
  assert.deepEqual(names((await search({})).picker.all), EVERY);
  const without = await search(NO_TORRENTS);
  assert.deepEqual(names(without.picker.all), ["ONLINE"]);
  assert.equal(names([without.picker.primary!])[0], "ONLINE");
  assert.deepEqual(names((await search(NO_ONLINE)).picker.all), TORRENTS);
  assert.deepEqual(
    names((await search({ animeSourcesOff: ["torrents", "online"] })).picker.all),
    [],
  );
});

test("Show everything lifts the limits, not the switch; a download by hand has all of them", async () => {
  const all = { showEverything: true };
  assert.deepEqual(names((await search(NO_TORRENTS, all)).picker.all), ["ONLINE"]);
  const byHand = await search(NO_TORRENTS, { ...all, everyKind: true });
  assert.deepEqual(names(byHand.picker.all), EVERY);
});

test("without the choice of source, or for a channel, the switch does not count", async () => {
  assert.deepEqual(
    names((await search({ ...NO_TORRENTS, animeSourceSwitch: false })).picker.all),
    EVERY,
  );
  const channel = { meta: { ...film, type: "tv" } };
  assert.equal(
    (await search(NO_ONLINE, channel)).picker.all.some((s) => names([s])[0] === "ONLINE"),
    true,
  );
});

const played = (ref: object, url: string) =>
  ({
    ...{ id: "a", actor: { profileId: "alex", storageProfileId: "alex", accountId: null } },
    ...{ playedAt: Date.now(), positionMs: 45_000, durationMs: 600_000, completed: false },
    src: { meta: film, title: film.name, url, streamRef: ref },
  }) as unknown as ActualPlayback;
const torrent = played(
  { infoHash: HASH, title: streams[0].title, addonId: manifest.id, size: 4e9 },
  "http://127.0.0.1:11470/x",
);

const page = (props: object, episode?: object) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <PlayPicker
            meta={(episode ? { ...film, type: "series" } : film) as never}
            episode={episode as never}
            {...props}
          />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
const found = () => names(peekPickerCache(film as never, undefined, true)?.result.picker.all);

for (const [way, props] of Object.entries({
  Play: { autoPlay: true },
  "Resume, of a torrent": {
    autoPlay: true,
    resume: true,
    continuation: playedAgain.continuationFor(torrent, torrent.actor),
  },
  "Choose by hand": { autoPlay: false },
}))
  test(`${way}: no torrent is offered or picked while torrents are off`, async () => {
    for (const child of [false, true])
      for (const off of [true, false]) {
        clearPickerCache();
        clearAddonStreamCache();
        twoPeople("Pier", { rdKey: "key", torrentYes: true, ...(off ? NO_TORRENTS : {}) });
        await installFromUrl("https://films.example/manifest.json");
        const close = await page(props);
        if (child) await open("Sam");
        await wait(500);
        try {
          const now = found();
          assert.equal(now.includes("ONLINE"), true, `${now}`);
          assert.equal(
            now.some((n) => n !== "ONLINE"),
            !off,
            `${now}`,
          );
        } finally {
          await close();
        }
      }
  });

test("a file on the disk is not offered while Local library is off", async () => {
  for (const off of [false, true]) {
    clearPickerCache();
    twoPeople("Pier", off ? { animeSourcesOff: ["local"] } : {});
    const close = await page({});
    await wait(500);
    assert.equal(/On your disk/.test(document.body.textContent ?? ""), !off);
    await close();
  }
});

test("Continue watching does not open the saved address of a kind that is off", async () => {
  const online = played({ title: "x", addonId: "a" }, "https://films.example/online.mkv");
  const debrid = played({ name: "[RD+] Example" }, "https://films.example/debrid.mkv");
  const went: string[] = [];
  const go = (target: ActualPlayback, off: string[]) =>
    playedAgain.continueActualPlayback(target, {}, {
      ...{ isCurrent: () => true, latest: () => target, active: () => null },
      ...{ localFileExists: async () => true, prepareServer: async (src: never) => src },
      openPlayer: () => went.push("player"),
      openPicker: () => went.push("picker"),
      kindOff: (src: never) => playedKindOff(src, { animeSourcesOff: off as never }),
    } as never);
  await act(async () => {
    await go(online, []);
    await go(online, ["online"]);
    await go(online, ["torrents"]);
    await go(debrid, ["torrents"]);
  });
  assert.deepEqual(went, ["player", "picker", "player", "picker"]);
  const home = { ...online.src, homeServer: {} };
  assert.equal(
    playedKindOff(home, { animeSourcesOff: ["online"] }),
    false,
    "a home server is its own",
  );
});

test("everything that searches ahead or plays goes through the same rules", () => {
  const src = new URL("../src/", import.meta.url).pathname;
  const files = execFileSync("grep", [
    "-rlE",
    "\\brunPipeline\\(",
    src,
    "--include=*.ts",
    "--include=*.tsx",
  ])
    .toString()
    .trim()
    .split("\n")
    .filter((f) => !f.endsWith("streams/pipeline.ts"));
  assert.ok(files.length >= 4, `${files}`);
  for (const f of files) assert.match(readFileSync(f, "utf8"), /buildEpisodePipelineInput\(/, f);
  const card = readFileSync(`${src}components/continue-card.tsx`, "utf8");
  assert.match(card, /playedKindOff\(src, settings\)/);
});

const STREAMED = {
  name: "Example Server 1",
  title: "The Film 1994 1080p",
  url: "https://films.example/STREAMED.m3u8",
};
let opened: string | undefined;
const Opened = () => {
  opened = useView().player?.url;
  return null;
};
/** The page of the film with one tab chosen: what its full list says, and what Play opens. */
async function listOn(tab: string, off: string[], offered: object[]) {
  const before = streams.splice(0, streams.length, ...(offered as typeof streams));
  clearPickerCache();
  clearAddonStreamCache();
  twoPeople("Pier", {
    animeSourcesOff: off,
    animeSourceStart: tab,
    animeSourceOrder: ["online", "torrents", "local"],
  });
  await installFromUrl("https://films.example/manifest.json");
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <TitleSources film meta={film as never} />
          <Opened />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  try {
    await wait(500);
    const line = document.body.textContent ?? "";
    await act(async () => void window.dispatchEvent(new Event(LIST_EVENT)));
    await wait(500);
    const list = document.querySelector("[data-source-page]")?.textContent ?? "";
    await act(
      async () =>
        void window.dispatchEvent(new CustomEvent(PLAY_HERE_EVENT, { detail: { meta: film } })),
    );
    await wait(1500);
    return { line, list, plays: opened };
  } finally {
    await close();
    streams.splice(0, streams.length, ...before);
  }
}

test("with torrents off, a source that does not say where it is from is under All only", async () => {
  const both = [streams[3], STREAMED];
  const all = await listOn("all", ["torrents"], both);
  const online = await listOn("online", ["torrents"], both);
  const alone = await listOn("online", ["torrents"], [streams[3]]);
  const single = await listOn("online", ["torrents", "local"], both);
  const onAll = await listOn("all", ["torrents"], [streams[3]]);
  // Play follows the same rule: nothing online, so the file on this device; on All the unsure one.
  assert.equal(online.plays, STREAMED.url);
  assert.equal(alone.plays, "/films/film.mkv");
  assert.equal(onAll.plays, "https://films.example/online.mkv");
  const unsure = /Other.*Source not stated/;
  assert.match(all.list, unsure);
  assert.match(all.list, /1080p.*Other/);
  assert.doesNotMatch(online.list, /Other|Source not stated/);
  assert.match(online.list, /Online streaming.*1080p/);
  assert.doesNotMatch(alone.list, /Other|Source not stated/);
  // The only place that is left has no tabs: its one list holds everything, or it would be lost.
  assert.doesNotMatch(single.line, /Online streaming/);
  assert.match(single.list, unsure);
});
