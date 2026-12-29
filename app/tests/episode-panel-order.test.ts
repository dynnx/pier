import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

const unsure = await import("../src/lib/streams/unsure.ts");

test("in the player's episode list a source that may be another title stands behind the others", () => {
  const source = (addonId: string, id: string, more = {}) => ({
    ...{ addonId, addonName: addonId, id, cached: {}, inLibrary: {}, url: null },
    ...more,
  });
  const library = [1, 2, 3].map((n) => source("library", `maybe ${n}`, { url: "x", unsure: true }));
  const all = [...library, source("add-on", "right")];
  const drawn: any[] = [];
  const walk = (node: any): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node?.type === "group") drawn.push(node.props);
    walk(node?.props?.children ?? []);
  };
  const own: Record<string, any> = {
    "react/jsx-runtime": Object.fromEntries(
      ["jsx", "jsxs", "Fragment"].map((name) => [
        name,
        (type: any, props: any) => ({ type, props }),
      ]),
    ),
    "@/lib/streams/unsure": unsure,
    "@/lib/streams/cached": { hasCachedMarker: () => false },
    "@/lib/debrid/registry": { useDebridClients: () => [] },
    "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    "@/lib/auth": { useAuth: () => ({}) },
    "@/lib/profiles": { useActiveKid: () => null },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/components/addon-logo": { resolveAddonLogo: () => null },
    "@/lib/providers/kitsu": { parseKitsuId: () => null },
    "@/lib/streams/anime-identity-core": { splitFranchiseDisplaySeason: () => null },
    "@/views/play-picker/use-addons": { useAddons: () => ({ addons: [] }) },
    "@/views/play-picker/use-imdb-id": { useImdbId: () => ({}) },
    "@/views/play-picker/use-stream-ids": { useStreamIds: () => [] },
    "@/views/play-picker/use-anime-alt-titles": { useAnimeAltTitles: () => null },
    "@/views/play-picker/use-pipeline-result": {
      usePipelineResult: () => ({ result: { picker: { all } }, pipelineDone: true }),
    },
    "./addon-group": { AddonGroup: "group" },
  };
  const mocks = new Proxy(own, { has: () => true, get: (t, name: string) => t[name] ?? {} });
  const h = hookHarness(
    "src/components/player/episode-panel/streams-view.tsx",
    "StreamsView",
    mocks,
  );
  walk(h.render({ meta: { id: "tt1" }, episode: { season: 1, episode: 1 } }));
  const names = drawn.map((one) => (one.group ?? one).streams?.[0].addonId);
  assert.deepEqual(names, ["add-on", "library"]);
});
