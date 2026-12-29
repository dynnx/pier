// A card is a button of its own. Search's empty page may not put it inside another one: a click
// would open the title twice, and a reader or the Tab key would meet two buttons for one card.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as lucide from "lucide-react";

const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  IntersectionObserver: class {
    observe() {}
    disconnect() {}
  },
});

const film = (id: string) => ({ id, type: "movie", name: id, poster: `https://x.invalid/${id}` });
const opened: string[] = [];
let closed = 0;
const openMeta = (meta: { id: string }) => opened.push(meta.id);
const nothing = () => {};

const mocks: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": jsx,
  "lucide-react": lucide,
  "@/components/icons/nav-glyph": { NavGlyph: () => null },
  "@/lib/feed/tags": { MOVIE_GENRES: { Drama: 18 } },
  "@/lib/features/install": { useInstallFeatures: () => ({}) },
  "@/lib/parental": { useParental: () => ({ locked: false, hiddenTabs: {} }) },
  "@/lib/i18n": { useT: () => (text: string) => text },
  "@/chrome/studio/use-studio": { useIsStudio: () => true },
  "@/lib/search-context": {
    useSearch: () => ({ recent: [], removeRecent: nothing, clearRecent: nothing, setQuery: nothing }),
  },
  "@/lib/settings": { useSettings: () => ({ settings: { tmdbKey: "", streaming: {} } }) },
  "@/lib/surprise-me": { surpriseMe: async () => null },
  "@/lib/providers/tmdb": {},
  "@/lib/providers/streaming": { SERVICES: {}, providerIdsFor: () => "" },
  "@/lib/view": { useView: () => ({ setView: nothing, openMeta }) },
  "@/lib/cinemeta": {
    topMovies: async (genre?: string) => [film(genre ? "genre-film" : "film")],
    topSeries: async () => [],
  },
  // Like the real card: a button that opens its title itself.
  "@/components/pick-card": {
    PickCard: ({ meta }: { meta: { id: string } }) => (
      <button type="button" data-card={meta.id} onClick={() => openMeta(meta)}>
        {meta.id}
      </button>
    ),
  },
};
const { outputText } = ts.transpileModule(
  readFileSync(new URL("../src/components/search/empty-state.tsx", import.meta.url), "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
);
const part = { exports: {} as any };
new Function("require", "module", "exports", outputText)(
  (name: string) => {
    if (/^@\/components\/icons\/\w+-icon$|^@\/components\/icons\/live-tv-icon$/.test(name))
      return new Proxy({}, { get: () => () => null });
    assert.ok(name in mocks, `Missing mock: ${name}`);
    return mocks[name];
  },
  part,
  part.exports,
);

const settle = () => React.act(() => new Promise<void>((done) => setTimeout(done, 20)));
const click = async (what: Element | null | undefined) => {
  assert.ok(what);
  await React.act(async () => what.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
  await settle();
};

test("a card in the empty Search page is one button, opens once and closes Search", async () => {
  const root = createRoot(document.getElementById("root")!);
  await React.act(async () =>
    root.render(<part.exports.EmptyState onClose={() => closed++} onOpenGuide={nothing} />),
  );
  await settle();

  assert.equal(document.querySelectorAll("button button").length, 0, "trending");
  await click(document.querySelector("[data-card=film]"));
  assert.deepEqual(opened, ["film"]);
  assert.equal(closed, 1);

  await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Drama"));
  assert.equal(document.querySelectorAll("button button").length, 0, "a genre");
  await click(document.querySelector("[data-card=genre-film]"));
  assert.deepEqual(opened, ["film", "genre-film"]);
  assert.equal(closed, 2);
  await React.act(async () => root.unmount());
});
