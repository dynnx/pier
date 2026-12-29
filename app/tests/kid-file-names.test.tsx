// A child reads no file name, group name or free text of a track (BUG 801, 804).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { cloneElement } from "react";
import "./_indexeddb-stub.ts";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (name, context, next) =>
    name.endsWith(".css?inline")
      ? { url: "data:text/javascript,export default ''", shortCircuit: true }
      : next(name.endsWith(".helpers") ? `${name}.ts` : name, context),
});
globalThis.self ??= window;
window.Element.prototype.scrollTo = () => {};
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
globalThis.fetch = window.fetch = (async () => Response.json({}, { status: 404 })) as typeof fetch;

const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { namesForChild } = await import("../src/lib/player/child-tracks.ts");
const { downloadConfirmation } = await import("../src/lib/download/confirmation.ts");
const lines = await import("../src/lib/player/child-lines.ts");
const { trackDisplayName } = await import("../src/lib/player/track-cycle.ts");
const { BpPlayerAudio } = await import("../src/views/big-picture/player/bp-player-sources.tsx");
const { BpPlayerSubtitles } =
  await import("../src/views/big-picture/player/bp-player-subtitles.tsx");
const { LocalStreamList } = await import("../src/views/play-picker/local-stream-card.tsx");
const { BpHomeServerRow, BpLocalRow } = await import("../src/views/big-picture/bp-stream-row.tsx");
const { JellyfinEmbyAdapter } = await import("../src/lib/media-server/jellyfin-emby.ts");
const { serverPlayableCopies } = await import("../src/lib/media-server/selectors.ts");
const { P2pConfirmModal } = await import("../src/views/play-picker/p2p-confirm-modal.tsx");
const { transferName } = await import("../src/views/downloads/studio/transfer-row.tsx");
const { Transport } = await import("../src/components/player/transport.tsx");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");

const none = () => {};
const same = (key: string) => key;
const FILE = "Paper.Boats.2011.1080p.BluRay.x264-TWO.mkv";
const track = (id: string, more: object) => ({
  ...{ id, label: `Track ${id}`, selected: id === "1" },
  ...more,
});
const AUDIO = [
  track("1", { kind: "audio", lang: "eng", title: "TWO 5.1 rip", channelCount: 6 }),
  track("2", { kind: "audio", lang: "eng", title: "Commentary by TWO", channelCount: 2 }),
  track("3", { kind: "audio", lang: "deu", title: "TWO" }),
  track("4", { kind: "audio", title: "www.two.example" }),
] as never[];
const WRITTEN = [
  track("1", { kind: "subtitle", lang: "eng", title: "English SDH [TWO]" }),
  track("2", { kind: "subtitle", lang: "eng", title: "TWO forced", forced: true }),
  track("3", {
    ...{ kind: "subtitle", lang: "deu", external: true, provider: "Films", release: FILE },
  }),
] as never[];
const GROUP = /TWO|two\.example|x264|Films/;
const text = () => document.body.textContent ?? "";
const labels = () =>
  [...document.querySelectorAll("[aria-label], [title]")]
    .map((one) => `${one.getAttribute("aria-label")} ${one.getAttribute("title")}`)
    .join("\n");
const inside = (page: React.ReactNode) =>
  mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <div data-bp-root="">{page}</div>
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );

test("a track is its language and kind, and the same language twice gets a number", () => {
  assert.deepEqual(namesForChild(AUDIO, same), [
    "English · 5.1",
    "English 2 · Commentary · Stereo",
    "German",
    "Track",
  ]);
  assert.deepEqual(namesForChild(WRITTEN, same), [
    "English · Hearing impaired",
    "English 2 · Forced",
    "German",
  ]);
});

const PAGES = {
  "the TV player's sound list": [
    <BpPlayerAudio
      {...({
        ...{ tracks: AUDIO, selectedId: "1", engine: "mpv", title: "Paper Boats" },
        ...{ delaySec: 0, onSelect: none, onDelay: none, onClose: none },
      } as never as React.ComponentProps<typeof BpPlayerAudio>)}
    />,
    /English 2 · Commentary · Stereo/,
  ],
  "the TV player's subtitle list": [
    <BpPlayerSubtitles
      {...({
        ...{
          tracks: WRITTEN,
          selectedId: "1",
          engine: "mpv",
          delaySec: 0,
          metaTitle: "Paper Boats",
        },
        ...{ onSelect: none, onDelay: none, onClose: none, onAddSubtitle: none },
      } as never as React.ComponentProps<typeof BpPlayerSubtitles>)}
    />,
    /English 2 · Forced/,
  ],
} as const;

for (const [name, [page, reads]] of Object.entries(PAGES))
  test(`${name} shows a child no words of the file (BUG 804)`, async () => {
    twoPeople("Pier", { preferredSubLangs: [], preferredLanguages: [] });
    const close = await inside(page);
    try {
      await wait(100);
      assert.match(text(), GROUP, "a grown-up reads them as before");
      await open("Sam");
      await wait(100);
      assert.match(text(), reads, text());
      assert.doesNotMatch(text(), GROUP);
      assert.doesNotMatch(labels(), GROUP);
    } finally {
      await close();
    }
  });

test("files on the disk and the torrent question say no file name to a child (BUG 801)", async () => {
  const entry = {
    ...{ id: "one", path: `/films/${FILE}`, filename: FILE, title: "Paper Boats", year: 2011 },
    ...{ type: "movie", size: 4e9, resolution: "1080p", addedAt: 1 },
  } as never;
  const stream = {
    ...{ name: "Films", title: FILE, parsedTitle: FILE, infoHash: "ab".repeat(20) },
    ...{ resolution: "1080p", source: "BluRay", codec: "AVC", hdrFormat: null, size: 4e9 },
    ...{ audio: { codec: "AAC", channels: 2 }, audioLanguages: [], seeders: 88, cached: {} },
    ...{ inLibrary: {}, behaviorHints: { filename: FILE }, addonId: "films", addonName: "Films" },
    ...{ releaseGroup: "TWO", reasons: [] },
  } as never;
  twoPeople("Pier", {});
  const close = await inside(
    <>
      <LocalStreamList entries={[entry]} onPlay={none} />
      <BpLocalRow entry={entry} onPick={none} />
      <P2pConfirmModal
        meta={{ id: "tt901", type: "movie", name: "Paper Boats" } as never}
        {...{ stream, hasDebrid: false, onConfirm: none, onCancel: none }}
      />
    </>,
  );
  try {
    await wait(50);
    assert.equal(text().split(FILE).length, 4);
    await open("Sam");
    await wait(50);
    assert.doesNotMatch(text() + labels(), GROUP);
    assert.match(text(), /Paper Boats.*1080p · Blu-ray/s);
  } finally {
    await close();
  }
});

test("a home server's copy in the TV layout says no file name to a child (BUG 801)", async () => {
  // What Jellyfin sends: it calls a version by its file's name.
  const film = {
    ...{ Id: "film", Type: "Movie", Name: "Paper Boats", Path: `/films/${FILE}` },
    MediaSources: [{ Id: "v1", Name: FILE.slice(0, -4), Path: `/films/${FILE}`, Size: 4e9 }],
  };
  const adapter = new JellyfinEmbyAdapter("jellyfin", "https://home.example");
  Object.assign(adapter, { fetchItemsPage: async () => ({ raw: [film], total: 1 }) });
  const connection = { id: "home", name: "Films", provider: "jellyfin", enabled: true } as never;
  const found = await adapter.synchronize(connection, { id: "all", name: "All" } as never);
  const [copy] = serverPlayableCopies(found.items, [connection]);
  assert.equal(copy.label, FILE.slice(0, -4));
  twoPeople("Pier", {});
  const close = await inside(
    <BpHomeServerRow
      {...{ copy, connection, title: "Paper Boats", status: "active" }}
      onPick={none}
    />,
  );
  try {
    await wait(50);
    assert.match(text(), GROUP, "a grown-up reads it as before");
    assert.match(labels(), GROUP);
    await open("Sam");
    await wait(50);
    assert.doesNotMatch(text() + labels(), GROUP);
    assert.match(text(), /Home server.*Paper Boats/s);
    assert.match(labels(), /Home server Paper Boats/);
  } finally {
    await close();
  }
});

test("the hotkey's note and a download are named without the file (BUG 801, 804)", async () => {
  twoPeople("Pier", {});
  const close = await mount(<div />);
  const saved = { path: `/films/${FILE}`, title: "Paper Boats", subtitle: "2011" } as never;
  try {
    assert.equal(trackDisplayName(AUDIO[1], AUDIO, same), "Commentary by TWO");
    assert.equal(transferName(saved), FILE);
    await act(async () => {});
    await open("Sam");
    assert.equal(trackDisplayName(AUDIO[1], AUDIO, same), "English 2 · Commentary · Stereo");
    assert.equal(transferName(saved), "Paper Boats · 2011");
  } finally {
    await close();
  }
});

test("the delete question and the player's title are without the file for a child (BUG 801)", async () => {
  twoPeople("Pier", {});
  const close = await mount(<div />);
  const saved = {
    ...{ id: "1", path: `/films/${FILE}`, title: "Paper Boats", subtitle: "S1 · E2" },
    kind: "video",
  };
  const ask = () => {
    const { summary, description } = downloadConfirmation([saved], "delete", "Paper Boats", "me");
    return `${summary}\n${description}`;
  };
  const found = { parsedTitle: "www.two.example - Paper Boats", title: FILE };
  try {
    assert.match(ask(), /^Paper\.Boats.*\n.*\/films\//s, "a grown-up reads which file it is");
    assert.equal(lines.sourcePlayTitle(found, "Paper Boats"), found.parsedTitle);
    await open("Sam");
    assert.doesNotMatch(ask(), GROUP);
    assert.doesNotMatch(ask(), /films/);
    assert.match(ask(), /^Paper Boats · S1 · E2\n/);
    assert.equal(lines.sourcePlayTitle(found, "Paper Boats"), "Paper Boats");
  } finally {
    await close();
  }
});

test("a language only the file knows is no heading for a child (BUG 804)", async () => {
  const tracks = [...WRITTEN, track("4", { kind: "subtitle", lang: "TWO Notice" })];
  twoPeople("Pier", { preferredSubLangs: [], preferredLanguages: [] });
  const list = PAGES["the TV player's subtitle list"][0];
  const close = await inside(cloneElement(list, { tracks: tracks as never[] }));
  try {
    await wait(100);
    assert.match(text(), /TWO NOTICE 1/);
    await open("Sam");
    await wait(100);
    assert.match(text(), /Unknown 1/, text());
    assert.doesNotMatch(text() + labels(), GROUP);
  } finally {
    await close();
  }
});

test("a child has a bar of its own in the Stremio layout too (BUG 804)", async () => {
  twoPeople("Pier", { playerChromeTheme: "stremio" });
  const bar = {
    snap: {
      ...emptySnapshot,
      status: "playing",
      durationSec: 5400,
      audioTracks: AUDIO,
      subtitleTracks: WRITTEN,
    },
    ...{ capabilities: {}, visible: true, title: "Paper Boats", engine: "mpv", onSubtitle() {} },
  };
  const close = await inside(<Transport {...(bar as never)} />);
  try {
    await open("Alex");
    await wait(100);
    assert.match(labels(), /Audio/, "a grown-up keeps the Stremio layout");
    await open("Sam");
    await wait(100);
    assert.doesNotMatch(labels(), /Audio|Speed|Cast|Subling/);
    // Its subtitle button turns them on and off, without a list of names.
    const button = document.querySelector<HTMLElement>('[aria-label="Subtitles"]');
    assert.ok(button, labels());
    await act(async () => button.click());
    await wait(100);
    assert.doesNotMatch(text() + labels(), GROUP);
  } finally {
    await close();
  }
});
