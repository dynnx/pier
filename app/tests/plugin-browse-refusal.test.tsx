import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act } from "react";
import { renderElement } from "./helpers/picker-dom.tsx";

type Answer = { sections?: object[]; results?: object[]; note?: string | null } | Error;
const bridge = { page: (): Answer => ({}), search: (): Answer => ({}), asked: 0 };
Reflect.set(globalThis, "__bridge", bridge);
const at = (path: string) => new URL(`../src/${path}`, import.meta.url).href;
const PLUGIN = `{ id: "p", hash: "h", name: "Alpha", format: "android-extension", enabled: true, native: { providerIds: ["one"] } }`;
const STORE = `
  const one = ${PLUGIN};
  export const streamPluginById = () => one;
  export const subscribeStreamPluginStore = () => [];
  export const installedStreamPluginsSync = () => [];
  export const installedStreamPluginsKnown = () => [];
  export const loadInstalledStreamPlugins = () => [];
  export const saveStreamPlugin = () => [];
  export const changeStreamPlugin = () => [];
  export const deleteStreamPlugin = () => [];
  export const loadStreamRepoRecords = () => [];
  export const saveStreamRepoRecord = () => [];
  export const deleteStreamRepoRecord = () => [];
`;
const STUBS: Record<string, string> = {
  // The bridge's own answers; everything above it is the app's code.
  [at("lib/streams/plugins/extension/bridge.ts")]: `
    const say = (a) => { if (a instanceof Error) throw a; return a; };
    const b = globalThis.__bridge;
    export const extensionsSupported = () => true;
    export const warmBridge = async () => {};
    export const bridgeProviders = async () => [{ id: "one", name: "One", types: ["Movie"], hasQuickSearch: false }];
    export const bridgeCatalogue = async () => [{ name: "Popular" }];
    export const bridgeCataloguePage = async () => { b.asked++; const a = say(b.page()); return { items: a.sections ?? [], note: a.note ?? null, hasNext: false }; };
    export const bridgeSearch = async () => { const a = say(b.search()); return { items: a.results ?? [], note: a.note ?? null }; };
    export const bridgeLoad = async () => ({ media: null, note: null });
    export const bridgeLoadLinks = async () => ({ links: [], subtitles: [], note: null });
    export const forgetBridgeProviders = () => {};`,
  [at("lib/streams/plugins/store.ts")]: STORE,
  [at("lib/streams/plugins/runnable.ts")]: `
    export const runnableStreamPlugins = () => [${PLUGIN}];
    export const pluginCatalogueSources = runnableStreamPlugins;
    export const providesOwnRows = () => true;`,
};
registerHooks({
  load: (url, context, next) =>
    /lottie/.test(url)
      ? { format: "module", shortCircuit: true, source: "export default {}" }
      : STUBS[url] ? { format: "module", shortCircuit: true, source: STUBS[url] } : next(url, context),
});
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IntersectionObserver: class {
    say: (entries: object[]) => void;
    constructor(say: (entries: object[]) => void) {
      this.say = say;
    }
    observe() {
      queueMicrotask(() => this.say([{ isIntersecting: true }]));
    }
    disconnect() {}
    unobserve() {}
  },
});
const { extensionCatalogueMetas } = await import("../src/lib/streams/plugins/extension/catalogue.ts");
const { searchPlugins } = await import("../src/lib/streams/plugins/extension/search.ts");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { PluginSection } = await import("../src/views/plugins.tsx");

const row = (name: string) =>
  ({ pluginId: "p", pluginName: "Alpha", providerId: "one", type: "movie", row: name }) as never;

test("a refused first page is a failure and is asked again; an empty one stays empty", async () => {
  bridge.page = () => ({ note: "HTTP 403" });
  await assert.rejects(extensionCatalogueMetas(row("A"), 1), /403/);
  bridge.page = () => ({ sections: [{ name: "Film", url: "https://a.test/1", type: "Movie" }] });
  assert.equal((await extensionCatalogueMetas(row("A"), 1)).length, 1);
  bridge.page = () => ({});
  assert.deepEqual(await extensionCatalogueMetas(row("B"), 1), []);
});

test("a search tells a plugin that could not look from one that has nothing", async () => {
  const ask = async () => {
    const failed: string[] = [];
    await searchPlugins("film", undefined, ({ name }, reason) => failed.push(`${name} ${reason}`));
    return failed;
  };
  bridge.search = () => ({ note: "HTTP 503" });
  assert.deepEqual(await ask(), ["Alpha HTTP 503"]);
  bridge.search = () => new Error("bridge gone");
  assert.deepEqual(await ask(), ["Alpha bridge gone"]);
  bridge.search = () => ({});
  assert.deepEqual(await ask(), []);
});

test("a plugin whose rows all failed says so and can be asked again", async () => {
  const list = ["C", "D"].map((id) => ({
    key: id,
    id,
    name: id,
    addonName: "Alpha",
    base: "pier-plugin:p/one",
    type: "movie",
  }));
  const { extensionCatalogueBase } = await import("../src/lib/streams/plugins/extension/catalogue.ts");
  for (const one of list) one.base = extensionCatalogueBase("p", "one");
  bridge.page = () => new Error("HTTP 502");
  const { unmount } = await renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <PluginSection name="Alpha" list={list as never} others={false} />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await act(async () => new Promise((yes) => setTimeout(yes, 50)));
  const root = document.getElementById("root")!;
  const buttons = root.querySelectorAll("button");
  assert.equal(buttons.length, 1);
  const text = root.textContent ?? "";
  assert.ok(text.length > "Alpha2Try again".length);
  assert.doesNotMatch(text, /502/, "the site's own words are put plainly");
  const before = bridge.asked;
  await act(async () => {
    buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((yes) => setTimeout(yes, 50));
  });
  assert.equal(bridge.asked, before + 2);
  assert.equal(root.querySelectorAll("button").length, 1);
  await unmount();
});

test("a row that brought titles is not hidden by its earlier failure", async () => {
  const { extensionCatalogueBase } = await import("../src/lib/streams/plugins/extension/catalogue.ts");
  const list = (ids: string[]) =>
    ids.map((id) => ({ key: id, id, name: id, addonName: "Alpha", base: extensionCatalogueBase("p", "one"), type: "movie" })) as never;
  let show: (ids: string[]) => void = () => {};
  const { useState } = await import("react");
  function Page() {
    const [ids, setIds] = useState(["E"]);
    show = setIds;
    return <PluginSection name="Alpha" list={list(ids)} others={false} />;
  }
  const wait = () => new Promise((yes) => setTimeout(yes, 50));
  bridge.page = () => new Error("HTTP 502");
  const { unmount } = await renderElement(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Page />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await act(wait);
  const root = document.getElementById("root")!;
  assert.equal(root.querySelectorAll("h3").length, 0);
  let page = 0;
  bridge.page = () =>
    page++ ? new Error("HTTP 502") : { sections: [{ name: "Film", url: "https://a.test/9", type: "Movie" }] };
  await act(async () => {
    show(["E", "F"]);
    await wait();
  });
  assert.equal(root.querySelectorAll("h3").length, 1);
  await unmount();
});
