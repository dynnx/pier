import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import "./helpers/picker-dom.tsx";
import { hookHarness } from "./helpers/hook-harness.ts";

// While season 2 loads slowly, the page still holds season 1. The button then marked season 1.
const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { EpisodeGridControls } = await import("../src/views/detail/episode-grid-controls.tsx");

const episodes = (season: number) =>
  [1, 2].map((episodeNumber) => ({
    seasonNumber: season,
    episodeNumber,
    airDate: "2020-01-01",
  }));

function button(active: number, listed: number, simklConnected = true) {
  const local: any[] = [];
  const others: string[] = [];
  const simkl: any[] = [];
  const stremio: string[] = [];
  const h = hookHarness("src/views/detail/series-episodes/use-mark-season.ts", "useMarkSeason", {
    "@/lib/manual-watched": {
      recordManualWatchedMeta() {},
      setManualWatchedMany: (_id: string, list: any[], on: boolean) =>
        local.push(...list.map((e) => `${e.season}:${e.episode} ${on}`)),
    },
    "@/lib/simkl/history": {
      markEpisodesWatched: (_ids: any, season: number, list: number[]) => simkl.push(season, list),
      unmarkEpisodesWatched: (_ids: any, season: number, list: number[]) =>
        simkl.push(season, list),
    },
    "@/lib/simkl/ids": {
      stremioIdToSimklTarget: () => ({ ok: true, target: { kind: "episode", show: { ids: {} } } }),
    },
    "@/lib/publicmetadb/history": {
      markPmdbWatched: async (target: string) => others.push(`PublicMetaDB ${target} true`),
      unmarkPmdbWatched: async (target: string) => others.push(`PublicMetaDB ${target} false`),
    },
    "@/lib/publicmetadb/ids": {
      stremioIdToPmdbTarget: (_id: string, at: any) => `${at.season}:${at.episode}`,
    },
    "@/lib/publicmetadb/provider": { usePublicMetaDb: () => ({ isConnected: true }) },
    "@/lib/media-provider-actions": {
      watchedProviderWrites: (_meta: any, on: boolean, { episodes, imdbId }: any) =>
        ["Trakt", "Simkl", "Stremio"].map((provider) => ({
          provider,
          run: async () => {
            const list = episodes.map((e: any) => `${e.season}:${e.episode}`);
            others.push(`${provider} ${imdbId} ${list} ${on}`);
          },
        })),
    },
    "@/lib/nuvio/nuvio-client": {
      isNuvioSignedIn: () => false,
      isNuvioProviderActive: () => false,
    },
    "@/lib/nuvio/nuvio-sync": {},
    "@/lib/stremio-episode-watched": {
      syncSeriesWatchedToStremio: async (meta: any, imdbId: string) =>
        stremio.push(`${meta.id} ${imdbId} after ${local.length}`),
    },
    "@/lib/local-cw": {},
    "@/lib/resume": {},
    "../helpers": { airedOnly: (list: any[]) => list },
  });
  const mark = h.render({
    meta: { id: "tt100", type: "series", name: "Show" },
    imdbId: "tt100",
    active,
    enrichedEpisodes: episodes(listed),
    simklConnected,
  });
  return { mark, local, simkl, others, stremio };
}

test("a press while the season loads leaves the season shown before alone", () => {
  for (const on of [true, false]) {
    const { mark, local, simkl, others } = button(2, 1);
    mark(on);
    assert.deepEqual([local, others], [[], []]);
    assert.deepEqual(simkl, []);
  }
});

test("once the season is there the button marks all of it", () => {
  const { mark, local, simkl } = button(2, 2);
  mark(true);
  assert.deepEqual(local, ["2:1 true", "2:2 true"]);
  assert.deepEqual(simkl, [2, [1, 2]]);
});

test("the season reaches Trakt and PublicMetaDB, with or without Simkl", () => {
  for (const on of [true, false])
    for (const simklConnected of [true, false]) {
      const { mark, others } = button(2, 2, simklConnected);
      mark(on);
      assert.deepEqual(others.sort(), [
        `PublicMetaDB 2:1 ${on}`,
        `PublicMetaDB 2:2 ${on}`,
        `Trakt tt100 2:1,2:2 ${on}`,
      ]);
    }
});

test("the season goes to Stremio from the button itself, not only from the open page (BUG 487)", () => {
  for (const on of [true, false]) {
    const { mark, stremio } = button(2, 2);
    mark(on);
    assert.deepEqual(stremio, ["tt100 tt100 after 2"], "once the ticks are kept here");
  }
  const early = button(2, 1);
  early.mark(true);
  assert.deepEqual(early.stremio, []);
});

test("the button waits while the season loads", async () => {
  const root = createRoot(document.getElementById("root")!);
  const pressed: boolean[] = [];
  const show = (loading: boolean) =>
    React.act(async () =>
      root.render(
        <SettingsProvider>
          <EpisodeGridControls
            {...({
              sort: "oldest",
              onSort() {},
              view: "grid",
              onView() {},
              allWatched: true,
              onMarkSeason: (on: boolean) => pressed.push(on),
              loading,
            } as any)}
          />
        </SettingsProvider>,
      ),
    );
  const press = () =>
    React.act(async () =>
      document.querySelector<HTMLElement>('[aria-label="Mark season as unwatched"]')!.click(),
    );
  await show(true);
  await press();
  assert.deepEqual(pressed, []);
  await show(false);
  await press();
  assert.deepEqual(pressed, [false]);
  await React.act(async () => root.unmount());
  const page = readFileSync(
    new URL("../src/views/detail/series-episodes.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /<EpisodeGridControls[\s\S]{0,600}?loading=\{loading\}/);
});
