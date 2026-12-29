// The Studio banner and the live channels in the row go by the same time as Continue Watching itself:
// an anime from long ago whose account record just changed stays behind there too (BUG 991).
import "./helpers/picker-dom.tsx";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { ChannelStat } from "../src/lib/iptv/channel-stats";
import type { LibraryItem } from "../src/lib/stremio";

const order = await import("../src/lib/cw-order");
const { buildStudioHeroSlides } = await import("../src/views/home/studio/studio-hero");
const { clearIdentityCardCache, groupCwCards, warmIdentityCards } =
  await import("../src/lib/identity/card-grouping");
const { setIdentityInvoker } = await import("../src/lib/identity/client");
const { resetIdentityFlags, setIdentityFlags } = await import("../src/lib/identity/flags");

const HOUR = 36e5;
const now = Date.now();
const title = (id: string, at: number) =>
  ({
    _id: id,
    type: "series",
    name: id,
    poster: "https://x/p.jpg",
    _mtime: new Date(at).toISOString(),
    state: { lastWatched: new Date(at).toISOString() },
  }) as unknown as LibraryItem;
const live = (id: string, lastAt: number) => ({ id, name: id, lastAt }) as unknown as ChannelStat;

const old = title("kitsu:7", now);
order.noteAccountTimes(new Map([["kitsu:7", { kept: now, watched: now - 200 * 24 * HOUR }]]));
const row = order.sortCwFinal([old, title("tt1", now - 3 * HOUR), title("tt2", now - 24 * HOUR)]);
const ids = (items: { _id: string }[]) => items.map((item) => item._id);

test("the banner shows the titles in the order of the row", () => {
  assert.deepEqual(ids(row), ["tt1", "tt2", "kitsu:7"]);
  assert.deepEqual(
    buildStudioHeroSlides(row, [live("a", now - HOUR), live("b", now - 5 * HOUR)], []).map(
      (slide) => slide.key,
    ),
    ["live:a", "cw:tt1", "live:b", "cw:tt2", "cw:kitsu:7"],
  );
});

test("a live channel goes before an anime from long ago in the row", () => {
  const require = createRequire(import.meta.url);
  const source = readFileSync(new URL("../src/views/home/cw-section.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const parts: Record<string, unknown> = {
    react: require("react"),
    "react/jsx-runtime": require("react/jsx-runtime"),
    "@/lib/cw-order": order,
    "@/components/continue-card": { ContinueCard: (p: { item: LibraryItem }) => `${p.item._id} ` },
    "@/components/row": { Row: (p: { children: unknown }) => h("div", null, p.children as never) },
    "@/chrome/studio/use-studio": { useIsStudio: () => true },
    "./mixed/home-look": { useMixSizes: () => ({ wide: 270 }) },
    "./studio/live-channels": {
      useRecentLiveChannels: () => [live("a", now - HOUR), live("b", now - 5 * HOUR)],
    },
    "./studio/studio-live-card": {
      StudioLiveCard: (p: { stat: ChannelStat }) => `live:${p.stat.id} `,
    },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/queue": { useQueueResumeItem: () => null },
    "@/lib/identity/use-card-grouping": { useIdentityCardGrouping: (items: unknown) => items },
    "@/lib/settings": { useSettings: () => ({ settings: {} }) },
    "@/lib/context-menu": { useContextMenuActions: () => ({}) },
  };
  const made: { CWSection?: (props: object) => never } = {};
  new Function("require", "exports", code)((name: string) => parts[name] ?? {}, made);
  const shown = (items: LibraryItem[]) =>
    renderToStaticMarkup(h(made.CWSection!, { signedIn: true, items, onDismiss() {} }))
      .replace(/<[^>]*>/g, "")
      .trim()
      .split(/\s+/);
  assert.deepEqual(shown(row), ["live:a", "tt1", "live:b", "tt2", "kitsu:7"]);
  assert.deepEqual(shown([old]), ["live:a", "live:b", "kitsu:7"]);
});

test("a show joined with its old season stays at the place of the season being watched", async () => {
  setIdentityFlags({ pack: true, cards: true });
  setIdentityInvoker(async (_command, args) =>
    (args as { ids: string[] }).ids.map((id) => ({
      id,
      entry: id === "kitsu:7" ? 1 : 2,
      title: id,
      mediaType: "TV",
      cardKey: id === "tt2" ? null : "tvdb:1",
      tvdb: 1,
      tmdb: 1,
      season: 1,
      offset: 0,
      provisional: id === "tt2",
    })),
  );
  try {
    await warmIdentityCards(row);
    assert.deepEqual(ids(groupCwCards(row)), ["tt1", "tt2"]);
  } finally {
    resetIdentityFlags();
    setIdentityInvoker(null);
    clearIdentityCardCache();
  }
});
