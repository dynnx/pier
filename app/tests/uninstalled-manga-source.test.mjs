import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createPluginStore } from "../src/lib/manga/plugins/store-factory.ts";
import { database, settle } from "./fixtures/plugin-database.mjs";

function load(file, parts) {
  const url = new URL(`../src/lib/${file}`, import.meta.url);
  if (!existsSync(url)) return {};
  const js = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", js)((id) => parts[id] ?? {}, exports);
  return exports;
}

const KINDS = { harbor: "x", aidoku: "ad-x", seanime: "seanime-x" };
const STOPS = ["code", "start"];

/** The real install code and store of one kind of source, with a stop at the download and at the
 * trial start. The source is there in version 1; version 2 is on offer. */
async function source(kind) {
  const id = KINDS[kind];
  const { rows, indexedDB } = database();
  globalThis.indexedDB = indexedDB;
  const held = createPluginStore("fixture");
  const p = { id, rows, warm: [], at: async () => {} };
  const now = () => held.pluginsSync().find((one) => one.id === id);
  const store = {
    installedPluginsSync: held.pluginsSync,
    savePlugin: held.savePlugin,
    changePlugin: held.changePlugin,
    deletePlugin: held.deletePlugin,
  };
  class PluginWorker {
    async meta() {
      await p.at("start");
      return { hasTags: true };
    }
    async call() {
      await p.at("start");
      return { tags: true };
    }
    dispose() {}
  }
  const get = async () => {
    await p.at("code");
    return new Response("new");
  };
  const shared = {
    "./store": store,
    "./worker-host": { PluginWorker },
    "./host-http": { assertSafeUrl: (url) => url },
    "./runtime": { disposePlugin() {}, warmPlugin: (one) => p.warm.push(one.version) },
    "@/lib/safe-fetch": { safeFetch: get, safeFetchBytes: get },
    "@/lib/digest": { sha256Hex: async (text) => text },
  };
  const keep = load("manga/plugins/keep.ts", shared);
  const aidoku = load("manga/plugins/aidoku.ts", {
    ...shared,
    "@/lib/addon-formats/aidoku/archive": { openAix: () => ({ source: { info: {}, v: 2 } }) },
  });
  const repo = load("manga/plugins/repo.ts", {
    ...shared,
    "./aidoku": aidoku,
    "./keep": keep,
    "./probe": load("manga/plugins/probe.ts", shared),
  });
  const seanime = load("manga/seanime/install.ts", {
    "@/lib/safe-fetch": shared["@/lib/safe-fetch"],
    "../plugins/host-http": shared["./host-http"],
    "../plugins/runtime": shared["./runtime"],
    "../plugins/store": store,
    "../plugins/keep": keep,
    "../plugins/worker-host": { PluginWorker },
    "./manifest": {
      SEANIME_PREFIX: "seanime-",
      rawFileUrl: (url) => url,
      seanimeProblem: () => null,
      seanimePreferences: () => ({}),
    },
  });
  const list = load("plugins/kinds/seanime-manga.ts", {
    "@/lib/manga/plugins": { installedPluginsSync: held.pluginsSync },
    "@/lib/manga/seanime/manifest": { SEANIME_PREFIX: "seanime-" },
    "@/lib/manga/seanime/install": {
      ...seanime,
      lookUpSeanime: async () => {
        await p.at("list");
        return [{ id: "x", version: "2", payloadUrl: "https://a.example/x" }];
      },
    },
    "@/lib/streams/plugins/types": { PluginError: Error },
  });
  await held.savePlugin({
    id,
    version: "1",
    source: "old",
    enabled: true,
    config: { place: "there" },
    format: kind === "harbor" ? undefined : kind,
  });
  const manifest = { id, version: "2", entry: "https://a.example/x" };
  if (kind === "aidoku") manifest.format = "aidoku";
  return Object.assign(p, load("manga/plugins/lifecycle.ts", shared), {
    now,
    held,
    keep,
    seanime,
    manifest,
    updateList: (list, onDone) => repo.updatePlugins(list, "https://a.example/list", onDone),
    setUp: () => aidoku.saveAidokuSettings(now(), { pass: "made-up", place: "here" }),
    install: () =>
      kind === "seanime"
        ? list.installSeanimeEntry({ id: "manga.x", foreign: { manifestUrl: "https://a.example" } })
        : repo.installPlugin(manifest, "https://a.example/list"),
  });
}

/** Does something during an update, once at each stop: to its end, or only begun. */
async function during(kind, act, check) {
  const original = globalThis.indexedDB;
  try {
    for (const stop of kind === "seanime" ? ["list", ...STOPS] : STOPS)
      for (const wait of [true, false]) {
        const p = await source(kind);
        p.at = async (here) => {
          if (here !== stop) return;
          p.at = async () => {};
          const done = act(p);
          if (wait) await done;
        };
        await p.install();
        await settle();
        check(p, `${stop}, ${wait ? "finished" : "begun"}`);
        assert.deepEqual(p.rows.get(p.id), p.now(), "kept as shown");
      }
  } finally {
    globalThis.indexedDB = original;
  }
}

for (const kind of Object.keys(KINDS)) {
  test(`${kind}: a source uninstalled during its update stays uninstalled`, () =>
    during(
      kind,
      (p) => p.uninstallPlugin(p.id),
      (p, when) => {
        assert.equal(p.now(), undefined, when);
        assert.equal(p.rows.size, 0, when);
      },
    ));

  test(`${kind}: a source switched off during its update stays off, with the new code`, () =>
    during(
      kind,
      (p) => p.setPluginEnabled(p.id, false),
      (p, when) => {
        assert.equal(p.now().enabled, false, when);
        assert.equal(p.now().version, "2", when);
      },
    ));

  test(`${kind}: a second update at the same time and one that fails do no harm`, async () => {
    await during(
      kind,
      (p) => p.install(),
      (p, when) => assert.equal(p.now().version, "2", when),
    );
    const original = globalThis.indexedDB;
    try {
      for (const stop of STOPS) {
        const p = await source(kind);
        const before = p.now();
        p.at = async (here) => {
          if (here === stop) throw new Error("no connection");
        };
        await assert.rejects(p.install());
        assert.equal(p.now(), before, stop);
        assert.equal(p.rows.get(p.id), before, stop);
      }
    } finally {
      globalThis.indexedDB = original;
    }
  });

  test(`${kind}: an update and a first install go as before`, async () => {
    const original = globalThis.indexedDB;
    try {
      const p = await source(kind);
      await p.setPluginEnabled(p.id, false);
      await p.install();
      assert.equal(p.now().version, "2");
      assert.equal(p.now().enabled, false);
      if (kind === "aidoku") assert.deepEqual(p.now().config, { place: "there" });
      await p.uninstallPlugin(p.id);
      await p.install();
      assert.equal(p.now().version, "2");
      assert.equal(p.now().enabled, true);
      if (kind === "aidoku") assert.equal(p.now().config, undefined);
      assert.deepEqual(p.rows.get(p.id), p.now());
    } finally {
      globalThis.indexedDB = original;
    }
  });
}

test("an Aidoku source set up during its update keeps what was filled in", () =>
  during(
    "aidoku",
    (p) => p.setUp(),
    (p, when) => {
      assert.deepEqual(p.now().config, { place: "here", pass: "made-up" }, when);
      assert.equal(p.now().version, "2", when);
    },
  ));

test("a source switched or set up just as it is uninstalled stays uninstalled", async () => {
  const original = globalThis.indexedDB;
  try {
    for (const act of [(p) => p.setPluginEnabled(p.id, true), (p) => p.setUp()])
      for (const first of ["uninstall", "act"]) {
        const p = await source("aidoku");
        await p.setPluginEnabled(p.id, false);
        const both = [() => p.uninstallPlugin(p.id), () => act(p)];
        if (first === "act") both.reverse();
        await Promise.all(both.map((one) => one()));
        await settle();
        assert.equal(p.now(), undefined, `${first} first`);
        assert.equal(p.rows.size, 0, `${first} first`);
        if (first === "uninstall") assert.deepEqual(p.warm, [], "not started again");
      }
  } finally {
    globalThis.indexedDB = original;
  }
});

for (const kind of ["harbor", "aidoku"])
  test(`${kind}: updating a whole list leaves out one uninstalled while it waits`, async () => {
    const original = globalThis.indexedDB;
    try {
      const p = await source(kind);
      const first = { id: "first", version: "2", entry: "https://a.example/first" };
      await p.held.savePlugin({ id: "first", version: "1", source: "old", enabled: true });
      p.at = async () => {
        p.at = async () => {};
        await p.uninstallPlugin(p.id);
      };
      const done = [];
      await p.updateList([first, p.manifest], (n) => done.push(n));
      assert.deepEqual([...p.rows.keys()], ["first"]);
      assert.equal(p.rows.get("first").version, "2");
      assert.equal(p.now(), undefined);
      assert.deepEqual(done, [1, 2]);
      p.at = async () => {
        throw new Error("no connection");
      };
      await p.updateList([first], (n) => done.push(n));
      assert.deepEqual(done, [1, 2, 1], "one that fails doesn't stop the rest");
    } finally {
      globalThis.indexedDB = original;
    }
  });

test("the list of sources on the page updates that way", () => {
  const card = "../src/views/manga/manga-sources-panel/extensions/repo-card.tsx";
  const text = readFileSync(new URL(card, import.meta.url), "utf8");
  assert.match(text, /await updatePlugins\(outdated, url,/);
  assert.doesNotMatch(text, /installPlugin\(/);
});

test("a Seanime source uninstalled while the installer loads stays uninstalled", async () => {
  const original = globalThis.indexedDB;
  try {
    for (const there of [true, false]) {
      const p = await source("seanime");
      if (!there) await p.uninstallPlugin(p.id);
      const page = load("../views/manga/manga-sources-panel/use-seanime.ts", {
        "@/lib/manga/plugins/keep": p.keep,
        "@/lib/manga/seanime/manifest": { SEANIME_PREFIX: "seanime-" },
        get "@/lib/manga/seanime/install"() {
          return there ? p.uninstallPlugin(p.id).then(() => p.seanime) : p.seanime;
        },
      });
      await page.installExtension({ id: "X", version: "2", payloadUrl: "https://a.example/x" });
      await settle();
      assert.equal(p.now()?.version, there ? undefined : "2");
      assert.equal(p.rows.size, there ? 0 : 1);
    }
  } finally {
    globalThis.indexedDB = original;
  }
  const big = "../src/views/big-picture/manga/bp-manga-sources.tsx";
  const text = readFileSync(new URL(big, import.meta.url), "utf8");
  assert.ok(text.indexOf("const prior = heldPlugin(") < text.indexOf("installSeanime(manifest, prior)"));
});
