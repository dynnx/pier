// @ts-nocheck
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const root = new URL("../src/", import.meta.url);

function load(path, mocks, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, root), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", ...Object.keys(globals), outputText)(
    (id) => {
      assert.ok(id in mocks, `Unexpected import: ${id}`);
      return mocks[id];
    },
    module,
    module.exports,
    ...Object.values(globals),
  );
  return module.exports;
}

class PluginError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

/** A source "starts" unless its code says broken. */
class PluginWorker {
  constructor(plugin) {
    this.plugin = plugin;
    PluginWorker.made.push(this);
  }
  static made = [];
  async meta() {
    if (this.plugin.source.includes("broken")) throw new Error("plugin worker crashed: no start");
    return { hasTags: true };
  }
  async call() {
    return this.plugin.source;
  }
  dispose() {
    this.gone = true;
  }
}

const REPO = "https://repo.example/index.json";
const web = (files) => async (url) => ({
  ok: true,
  text: async () => files[url.split("/").pop()],
});
const probe = () =>
  existsSync(new URL("lib/manga/plugins/probe.ts", root))
    ? load("lib/manga/plugins/probe.ts", {
        "@/lib/streams/plugins/types": { PluginError },
        "./worker-host": { PluginWorker },
      })
    : {};

function native(files, held = []) {
  let list = held;
  const store = {
    installedPluginsSync: () => list,
    savePlugin: async (p) => {
      list = [...list.filter((x) => x.id !== p.id), p];
    },
    changePlugin: async (id, change) => {
      const next = change(list.find((x) => x.id === id));
      if (next) list = [...list.filter((x) => x.id !== id), next];
    },
  };
  const repo = load("lib/manga/plugins/repo.ts", {
    "./keep": load("lib/manga/plugins/keep.ts", { "./store": store }),
    "@/lib/addon-formats/shared/text": {},
    "@/lib/digest": { sha256Hex: async (s) => s },
    "@/lib/safe-fetch": { safeFetch: web(files) },
    "./host-http": { assertSafeUrl: (u) => u },
    "./aidoku": {},
    "./runtime": { disposePlugin: () => {} },
    "./probe": probe(),
  });
  return { install: () => repo.installPlugin(MANIFEST, REPO), list: () => list };
}
const MANIFEST = { id: "one", name: "One", version: "2", lang: "en", nsfw: false, entry: "one.js" };
const OLD = { ...MANIFEST, version: "1", repoUrl: REPO, source: "old", enabled: true };

test("an updated manga source stays switched off, a new one starts switched on", async () => {
  const off = native({ "one.js": "new" }, [{ ...OLD, enabled: false }]);
  await off.install();
  assert.equal(off.list()[0].source, "new");
  assert.equal(off.list()[0].enabled, false);
  const fresh = native({ "one.js": "new" });
  await fresh.install();
  assert.equal(fresh.list()[0].enabled, true);
  assert.equal(fresh.list()[0].hasTags, true);
});

test("a manga update that doesn't start leaves the working copy and says why", async () => {
  const h = native({ "one.js": "<html>broken</html>" }, [OLD]);
  await assert.rejects(h.install(), (e) => e.code === "start-failed" && e.message === "no start");
  assert.deepEqual(h.list(), [OLD]);
  const fresh = native({ "one.js": "broken" });
  await assert.rejects(fresh.install());
  assert.deepEqual(fresh.list(), []);
});

function mangayomi(files, index) {
  let list = [];
  const fetched = [];
  const store = {
    mangayomiSourcesSync: () => list,
    mangayomiSourcesKnown: () => true,
    loadMangayomiSources: async () => list,
    deleteMangayomiSource: async () => {},
    saveMangayomiSource: async (r) => {
      list = [...list.filter((x) => x.id !== r.id), r];
    },
    changeMangayomiSource: async (id, change) => {
      const now = list.find((x) => x.id === id);
      const next = now && change(now);
      if (next) list = [...list.filter((x) => x.id !== id), next];
    },
  };
  const prelude = { buildMangayomiSource: (r) => r.source };
  const sources = load("lib/manga/sources/mangayomi.ts", {
    "@/lib/manga/plugins/worker-host": { PluginWorker },
    "@/lib/manga/plugins/adapter": new Proxy({}, { get: () => (v) => v }),
    "./mangayomi/prelude": prelude,
    "./mangayomi/store": store,
  });
  const repo = load("lib/manga/sources/mangayomi/repo.ts", {
    "@/lib/digest": { sha256Hex: async (s) => s },
    "@/lib/safe-fetch": {
      safeFetch: (u) => {
        fetched.push(u.split("/").pop());
        return web({ ...files, "index.json": JSON.stringify(index) })(u);
      },
    },
    "@/lib/manga/plugins/host-http": { assertSafeUrl: (u) => u },
    "@/lib/manga/plugins/worker-host": { PluginWorker },
    "@/lib/manga/plugins/probe": probe(),
    "../mangayomi": sources,
    "./prelude": prelude,
    "./store": store,
  });
  return {
    files,
    index,
    fetched,
    list: () => list,
    find: (n) => list.find((r) => r.name === n),
    off: (n) => (list = list.map((r) => (r.name === n ? { ...r, enabled: false } : r))),
    install: (i) => repo.installMangayomiSource({ ...index[i] }, REPO),
    all: () => repo.importMangayomiRepo(REPO),
    provider: (n) =>
      sources.makeMangayomiProvider(
        list.find((r) => r.name === n),
        false,
      ),
  };
}
const entry = (name, version = "1") => ({
  id: name,
  name,
  version,
  lang: "en",
  baseUrl: `https://${name}.example`,
  sourceCodeUrl: `${name}.js`,
  sourceCodeLanguage: 1,
});

test("Install all of a Mangayomi repository leaves what is there and keeps the switch", async () => {
  const h = mangayomi({ "a.js": "a1", "b.js": "b1", "c.js": "c1" }, [entry("a"), entry("b")]);
  await h.all();
  h.off("a");
  h.off("b");
  h.fetched.length = 0;
  h.index[1].version = "2";
  h.files["b.js"] = "b2";
  h.index.push(entry("c"));
  assert.deepEqual(await h.all(), { installed: 3, failed: 0 });
  assert.deepEqual(h.fetched, ["index.json", "b.js", "c.js"]);
  assert.deepEqual(
    ["a", "b", "c"].map((n) => [h.find(n).source, h.find(n).enabled]),
    [
      ["a1", false],
      ["b2", false],
      ["c1", true],
    ],
  );
});

test("a Mangayomi update that doesn't start leaves the working copy", async () => {
  const h = mangayomi({ "a.js": "good" }, [entry("a")]);
  await h.install(0);
  h.files["a.js"] = "broken";
  await assert.rejects(h.install(0), (e) => e.code === "start-failed");
  assert.equal(h.find("a").source, "good");
});

test("an updated Mangayomi source runs its new code at once", async () => {
  const h = mangayomi({ "a.js": "old" }, [entry("a")]);
  await h.install(0);
  assert.equal(await h.provider("a").popular(0), "old");
  h.files["a.js"] = "new";
  await h.install(0);
  assert.equal(await h.provider("a").popular(0), "new");
});
