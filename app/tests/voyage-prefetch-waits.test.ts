import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const cache = await import("../src/lib/picker-cache.ts");
const meta = { id: "tmdb:movie:1", type: "movie", name: "Film" } as any;

test("the list made ahead of the journey waits for the IMDb number the add-ons need", async () => {
  cache.clearPickerCache();
  let imdb = { id: null as string | null, verified: false, settled: false };
  const asked: (string | null)[] = [];
  const one = { settings: {}, debrids: [], addons: [], titles: [] };
  const h = hookHarness("src/components/voyage/voyage-prefetch.tsx", "VoyagePrefetch", {
    "@/lib/auth": { useAuth: () => ({ authKey: null }) },
    "@/lib/debrid/playback-preparation": { prepareCachedDebridStreams: async () => {} },
    "@/lib/debrid/registry": { useDebridClients: () => one.debrids },
    "@/lib/picker-cache": cache,
    "@/lib/streams/limits": { streamLimitsKey: () => "", streamLimitsOf: () => ({}) },
    "@/lib/settings": { useSettings: () => one },
    "@/lib/streams/child-filter": { useChildFilter: () => ({ filter: null }) },
    "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: (input: any) => input },
    "@/lib/streams/stream-ids": {
      hasAnimeStreamIds: () => false,
      preferredAnimeImdbStreamId: () => undefined,
    },
    "@/lib/streams/pipeline": {
      runPipeline: async (input: any) => {
        asked.push(input.imdbId);
        const all = input.imdbId ? ["library", "add-on"] : ["library"];
        return { picker: { all }, raw: { addon: [] }, debridErrors: [], addonErrors: [] };
      },
    },
    "@/lib/streams/plugins": { isPluginAddon: () => false, pluginCacheTokens: () => [] },
    "@/views/play-picker/use-addons": { useAddons: () => ({ addons: one.addons }) },
    "@/views/play-picker/use-anime-alt-titles": { useAnimeAltTitles: () => one.titles },
    "@/views/play-picker/use-imdb-id": { useImdbId: () => imdb },
    "@/views/play-picker/use-stream-ids": { useStreamIds: () => one.titles },
    "@/views/play-picker/picker-utils": { stampAddonOrder() {} },
  });
  h.render({ meta });
  await flushPromises();
  imdb = { id: "tt1", verified: true, settled: true };
  h.render({ meta });
  await flushPromises();
  assert.deepEqual(asked, ["tt1"]);
});
