// A grown-up's saved source filter never becomes a child's (BUG 726).
import assert from "node:assert/strict";
import test from "node:test";
import { act, chosen, mount, now, open, twoPeople, wait } from "./helpers/two-people.tsx";

const { importDomains } = await import("../src/lib/profile-import.ts");
const { useSettings } = await import("../src/lib/settings.tsx");
const { SettingsProfileBridge } = await import("../src/lib/settings-profile-bridge.tsx");
const { childFilterNow, useChildFilter } = await import("../src/lib/streams/child-filter.ts");
const { peekPickerCache, setPickerCache } = await import("../src/lib/picker-cache.ts");
const { rankDownloadCandidates, rulesOfWhoIsOpen } =
  await import("../src/lib/auto-download/resolve.ts");
const { downloadSeasonPerEpisode } = await import("../src/lib/download/season-download.ts");
const { downloadsSnapshot } = await import("../src/lib/download/downloads-store.ts");
const { StreamFiltersPanel } = await import("../src/views/settings/stream-filters-panel.tsx");

const SAVED = {
  customStreamFilters: [
    { id: "f", name: "Only 4K", resolution: ["4K"] },
    { id: "g", name: "Small", maxSizeGb: 2 },
  ],
  activeStreamFilterId: "f",
  streamMaxSizeGb: 5,
};
const ADDON = {
  transportUrl: "https://films.example/manifest.json",
  manifest: {
    id: "example.films",
    name: "Films",
    version: "1.0.0",
    resources: ["stream"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
    catalogs: [],
  },
};
/** Only so a download can be written down. Nothing is saved. */
const desktop = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  transformCallback: () => 1,
  invoke: async (name: string) => {
    if (name === "harbor_download_dir") return "/downloads";
    throw new Error(`not here: ${name}`);
  },
};
const KID = { age: 7, curfewMinutes: null, parentPinHash: null };
let filter: ReturnType<typeof useChildFilter>;
let settings: ReturnType<typeof useSettings>["settings"];
function Look() {
  filter = useChildFilter();
  ({ settings } = useSettings());
  return null;
}
const begin = async (kept: "Pier" | "Nuvio" = "Pier") => {
  twoPeople(kept, SAVED);
  const close = await mount(
    <>
      <SettingsProfileBridge />
      <Look />
      <StreamFiltersPanel />
    </>,
  );
  await wait();
  return close;
};
const go = async (id: string) => {
  await act(async () => void now.selectProfile(id, { unlocked: true, parent: true }));
  await wait();
};
const press = async (label: string) => {
  await act(async () => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click());
  await wait();
};

for (const kept of ["Pier", "Nuvio"] as const)
  test(`a child who had a filter keeps it, and a grown-up's is not touched (${kept})`, async () => {
    const close = await begin(kept);
    try {
      assert.equal(filter.filter, null);
      assert.equal(filter.child, false);
      await open("Sam");
      assert.equal(filter.filter?.id, "f");
      await act(async () => filter.set(null));
      assert.equal(filter.filter, null);
      await open("Alex");
      assert.equal(settings.activeStreamFilterId, "f");
      await open("Sam");
      assert.equal(filter.filter, null, "it stays off");
    } finally {
      await close();
    }
  });

test("a new child starts without one, also with copied settings; the other wishes stay", async () => {
  const close = await begin();
  try {
    let shares = "";
    let copied = "";
    await act(async () => {
      const make = (name: string) =>
        now.createProfile({ name, avatar: null, color: "#111111", kid: KID }).id;
      shares = make("Kim");
      copied = make("Lee");
      importDomains("alex", copied, ["settings"]);
      now.updateProfile(copied, { settingsLinked: false });
    });
    for (const id of [shares, copied]) {
      await go(id);
      assert.equal(filter.child, true);
      assert.equal(filter.filter, null);
      assert.equal(settings.streamMaxSizeGb, 5);
    }
  } finally {
    await close();
  }
});

test("a profile that is turned into a child's starts without one, every time", async () => {
  const close = await begin();
  try {
    let id = "";
    await act(async () => {
      id = now.createProfile({ name: "Kim", avatar: null, color: "#111111" }).id;
      importDomains("alex", id, ["settings"]);
      now.updateProfile(id, { settingsLinked: false });
    });
    await act(async () => now.updateProfile(id, { kid: KID }));
    await go(id);
    assert.equal(filter.child, true);
    assert.equal(filter.filter, null);
    await act(async () => filter.set("f"));
    assert.equal(filter.filter?.id, "f");
    await open("Alex");
    await act(async () => now.updateProfile(id, { kid: null }));
    await act(async () => now.updateProfile(id, { kid: KID }));
    await go(id);
    assert.equal(filter.filter, null);
  } finally {
    await close();
  }
});

test("in a child's profile the settings choose the filter for that child only", async () => {
  const close = await begin();
  try {
    await open("Sam");
    await press("Turn off Only 4K");
    assert.equal(filter.filter, null);
    assert.equal(settings.activeStreamFilterId, "f");
    await press("Use Small");
    assert.equal(filter.filter?.id, "g");
    assert.equal(settings.activeStreamFilterId, "f");
    await press("Use no saved stream filter");
    assert.equal(filter.filter, null);
    await open("Alex");
    await press("Turn off Only 4K");
    assert.equal(settings.activeStreamFilterId, null);
  } finally {
    await close();
  }
});

test("a list found for a grown-up is gone for the child, and so is one from before a change (BUG 748)", async () => {
  const close = await begin();
  const film = { id: "tt901", type: "movie", name: "Paper Boats" } as never;
  const keep = () => {
    const found = { picker: { all: [{}] }, rejected: [], debridErrors: [], addonErrors: [] };
    setPickerCache(film, undefined, found as never, "a grown-up's");
    assert.ok(peekPickerCache(film));
  };
  try {
    keep();
    await open("Sam");
    await wait();
    assert.equal(peekPickerCache(film), null, "the switcher in the player and casting read it");
    keep();
    await act(async () => filter.set("g"));
    assert.equal(peekPickerCache(film), null);
  } finally {
    await close();
  }
});

for (const kept of ["Pier", "Nuvio"] as const)
  test(`downloading episode by episode keeps to a child's filter (${kept}, BUG 748)`, async () => {
    const close = await begin(kept);
    try {
      assert.equal(childFilterNow(settings), null);
      await open("Sam");
      await act(async () => filter.set("g"));
      assert.equal(childFilterNow(settings)?.id, "g");
      const before = globalThis.fetch;
      const size = 9 * 1024 ** 3;
      const big = {
        name: "Films",
        title: "Paper.Boats.S01E01.1080p.WEB-DL.x264 9 GB",
        url: "https://films.example/big.mkv",
        behaviorHints: { filename: "Paper.Boats.S01E01.1080p.WEB-DL.x264.mkv", videoSize: size },
      };
      globalThis.fetch = window.fetch = async (input) =>
        String(input instanceof Request ? input.url : input).startsWith(
          "https://films.example/stream",
        )
          ? Response.json({ streams: [big] })
          : Response.json({}, { status: 404 });
      const find = (asked: boolean) =>
        rankDownloadCandidates(
          { id: "tt902", type: "series", name: "Paper Boats" } as never,
          { season: 1, episode: 1 },
          {
            allowP2p: false,
            maxHeight: null,
            imdbId: null,
            debrids: [],
            addons: [ADDON as never],
            signal: new AbortController().signal,
            rules: asked ? rulesOfWhoIsOpen() : undefined,
          },
        );
      try {
        assert.equal((await find(false)).length, 1, "a grown-up's rule finds it");
        assert.equal((await find(true)).length, 0);
      } finally {
        globalThis.fetch = window.fetch = before;
      }
    } finally {
      await close();
    }
  });

const hash = (episode: string) => episode.repeat(40);
/** A debrid service that has everything. */
const debrid = {
  slug: "rd",
  name: "Real-Debrid",
  cacheCheck: async (hashes: string[]) => ({
    ok: true,
    data: Object.fromEntries(hashes.map((one) => [one.toLowerCase(), true])),
  }),
  listLibrary: async () => ({ ok: true, data: [] }),
  playableUrl: async (magnet: string) => {
    const url = `https://debrid.example/${/btih:(.)/.exec(magnet)?.[1]}.mkv`;
    return { ok: true, data: { url, filesize: 9 * 1024 ** 3 } };
  },
};

for (const [starts, opened, wanted] of [
  ["Sam", "Alex", []],
  ["Alex", "Sam", [1, 2, 3, 4]],
] as const)
  test(`a season started by ${starts} keeps to those rules when ${opened} is opened (BUG 789)`, async () => {
    const close = await begin();
    const before = globalThis.fetch;
    try {
      await open("Sam");
      await act(async () => filter.set("g"));
      await open("Alex");
      await act(async () => chosen.update({ activeStreamFilterId: null, streamMaxSizeGb: null }));
      await open(starts);
      Object.assign(window, { __TAURI_INTERNALS__: desktop });
      const id = `tt90${starts.length}`;
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      const asked: string[] = [];
      globalThis.fetch = window.fetch = async (input) => {
        const url = decodeURIComponent(String(input instanceof Request ? input.url : input));
        const episode = /^https:\/\/films\.example\/stream\/series\/[^/]*:1:(\d)\.json/.exec(
          url,
        )?.[1];
        if (!episode) return Response.json({}, { status: 404 });
        asked.push(episode);
        await held;
        const name = `Paper.Boats.S01E0${episode}.1080p.WEB-DL.x264`;
        const behaviorHints = { filename: `${name}.mkv`, videoSize: 9 * 1024 ** 3 };
        return Response.json({
          streams: [
            { name: "Films", title: `${name} 9 GB`, infoHash: hash(episode), behaviorHints },
          ],
        });
      };
      const season = downloadSeasonPerEpisode({
        meta: { id, type: "series", name: "Paper Boats" } as never,
        episodes: [1, 2, 3, 4].map((episode) => ({ season: 1, episode })),
        addons: [ADDON as never],
        debrids: [debrid as never],
        allowP2p: false,
        signal: new AbortController().signal,
      });
      await wait(50);
      assert.ok(asked.length > 0 && asked.length < 4, "the last ones still have to be looked up");
      await open(opened);
      release();
      let result: Awaited<typeof season> | undefined;
      await act(async () => (result = await season));
      assert.equal(asked.length, 4);
      const begun = downloadsSnapshot().filter((one) => one.metaId === id);
      assert.deepEqual(begun.map((one) => one.episode).sort(), wanted);
      assert.equal(result!.failed, 4 - wanted.length);
    } finally {
      Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
      globalThis.fetch = window.fetch = before;
      await close();
    }
  });
