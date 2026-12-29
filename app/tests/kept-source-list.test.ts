import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { flushPromises, hookHarness } from "./helpers/hook-harness.ts";

const cache = await import("../src/lib/picker-cache.ts");
const meta = { id: "tmdb:movie:1", type: "movie", name: "Film" } as any;
const same = { addons: [], debrids: [], settings: {}, animeTitles: null };

/** The picker's list: each search answers with what `sources` says at that moment. */
function picker() {
  const asked: (string | null)[] = [];
  let sources = { all: ["library"], addonErrors: [] as unknown[] };
  const h = hookHarness(
    "src/views/play-picker/use-pipeline-result.ts",
    "usePipelineResult",
    {
      "@/lib/debrid/registry": {},
      "@/lib/picker-cache": cache,
      "@/lib/streams/addons": { clearAddonStreamCache() {} },
      "@/lib/streams/plugins": { pluginCacheTokens: () => [] },
      "@/lib/streams/child-filter": { useChildFilter: () => ({ filter: null }) },
      "@/lib/streams/limits": { streamLimitsKey: () => "", streamLimitsOf: () => ({}) },
      "@/lib/streams/pipeline": {
        runPipeline: async (input: any) => {
          asked.push(input.imdbId);
          return {
            picker: { all: [...sources.all] },
            rejected: [],
            debridErrors: [],
            addonErrors: sources.addonErrors,
            raw: { addon: [], library: [] },
          };
        },
      },
      "@/lib/streams/episode-pipeline-input": { buildEpisodePipelineInput: (input: any) => input },
      "@/lib/streams/stream-ids": {
        hasAnimeStreamIds: () => false,
        preferredAnimeImdbStreamId: () => undefined,
      },
      "./picker-utils": {
        pickerErrorTransport: () => null,
        pipelineError: (error: unknown) => error,
        stampAddonOrder() {},
      },
    },
    { performance },
  );
  const show = async (imdbId: string | null, imdbSettled: boolean, streamIds: string[]) => {
    const args = { ...same, meta, episode: undefined, imdbId, imdbSettled, streamIds };
    h.render(args);
    await flushPromises();
    h.render(args);
    await flushPromises();
    return h.render(args);
  };
  return { asked, show, answers: (next: Partial<typeof sources>) => Object.assign(sources, next) };
}
const early = ["tmdb:1"];
const late = ["tt1", "tmdb:1"];

test("the add-ons are asked when the IMDb number comes after a first short list", async () => {
  cache.clearPickerCache();
  const p = picker();
  assert.deepEqual((await p.show(null, false, early)).result.picker.all, ["library"]);
  p.answers({ all: ["library", "add-on"] });
  const list = await p.show("tt1", true, late);
  assert.deepEqual(list.result.picker.all, ["library", "add-on"]);
  assert.deepEqual(p.asked, [null, "tt1"]);
  // Opened again, the whole list is there at once.
  const again = picker();
  assert.equal((await again.show(null, false, early)).result.picker.all.length, 2);
  await again.show("tt1", true, late);
  assert.deepEqual(again.asked, []);
});

test("a title without an IMDb number is not searched twice", async () => {
  cache.clearPickerCache();
  const p = picker();
  await p.show(null, false, early);
  await p.show(null, true, early);
  const again = picker();
  await again.show(null, false, early);
  assert.deepEqual([p.asked, again.asked], [[null], []]);
});

test("a list with a source that could not be reached still says so when it is opened again", async () => {
  cache.clearPickerCache();
  const failure = { name: "Add-on", code: "timeout" };
  const p = picker();
  p.answers({ addonErrors: [failure] });
  await p.show("tt1", true, late);
  assert.deepEqual((await picker().show("tt1", true, late)).result.addonErrors, [failure]);
});
