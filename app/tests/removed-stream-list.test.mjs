import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createPluginStore } from "../src/lib/manga/plugins/store-factory.ts";

const source = readFileSync(
  new URL("../src/lib/streams/plugins/repos.ts", import.meta.url),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function lists() {
  const saved = new Map();
  let answer;
  class PluginError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }
  const parts = {
    "@/lib/manga/plugins/host-http": { assertSafeUrl: (url) => url },
    "@/lib/server/info": { harborServer: () => null },
    "./fetch-json": { fetchRepoJson: () => new Promise((yes, no) => (answer = { yes, no })) },
    "./foreign": { isForeignFormat: () => false },
    "./manifest": {
      normalizeRepoUrl: (url) => url,
      repoUrlCandidates: (url) => [url],
      parseStreamRepoManifest: (value) => ({ name: value.name, entries: [{ id: "a" }] }),
      pluginIdFor: (url, id) => `${url}/${id}`,
    },
    "./install": { uninstallStreamPlugin: async () => {} },
    "./store": {
      installedStreamPluginsSync: () => [],
      saveStreamRepoRecord: async (r) => void saved.set(r.url, r),
      deleteStreamRepoRecord: async (url) => void saved.delete(url),
      loadStreamRepoRecords: async () => [...saved.values()],
    },
    "./types": { PluginError },
  };
  const exports = {};
  new Function("require", "exports", js)((id) => parts[id], exports);
  return { ...exports, saved, answer: () => answer };
}
const URL_A = "https://lists.test/a.json";
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("a list removed while it is being read again stays removed", async () => {
  for (const end of ["yes", "no"]) {
    const l = lists();
    const adding = l.addStreamRepo(URL_A);
    l.answer().yes({ name: "A" });
    await adding;
    const again = l.refreshStreamRepo(URL_A);
    await turn();
    await l.removeStreamRepo(URL_A);
    l.answer()[end](end === "yes" ? { name: "A" } : new Error("down"));
    await again;
    assert.deepEqual(l.streamReposSync(), [], end);
    assert.equal(l.saved.size, 0, end);
  }
});

test("a list that is still there is read again and can be added once more", async () => {
  const l = lists();
  const adding = l.addStreamRepo(URL_A);
  l.answer().yes({ name: "A" });
  await adding;
  const again = l.refreshStreamRepo(URL_A);
  l.answer().yes({ name: "New name" });
  assert.equal((await again).name, "New name");
  assert.equal(l.saved.get(URL_A).name, "New name");
  await l.removeStreamRepo(URL_A);
  const back = l.addStreamRepo(URL_A);
  l.answer().yes({ name: "A" });
  await back;
  assert.equal(l.streamReposSync().length, 1);
});

/** A small database: one transaction after the other, each at a moment of its own. */
function database(wait) {
  const kept = { plugins: new Map(), repos: new Map() };
  let last = Promise.resolve();
  const db = {
    transaction(name) {
      const rows = kept[name];
      const work = [];
      const ask = (answer) => {
        const request = {};
        work.push(() => {
          request.result = answer();
          request.onsuccess?.();
        });
        return request;
      };
      const tx = {
        objectStore: () => ({
          get: (id) => ask(() => rows.get(id)),
          getAll: () => ask(() => [...rows.values()]),
          put: (row) => ask(() => void rows.set(row.id ?? row.url, row)),
          delete: (id) => ask(() => void rows.delete(id)),
        }),
      };
      last = last.then(async () => {
        await wait();
        while (work.length) work.shift()();
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  const open = () => {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  };
  return { kept, indexedDB: { open } };
}

test("an extension uninstalled while its list is read again stays uninstalled", async () => {
  const original = globalThis.indexedDB;
  let seed = 7;
  const chance = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const turns = async (n) => {
    for (; n > 0; n--) await turn();
  };
  const wrong = { stored: 0, shown: 0, kept: 0, updates: 0 };
  try {
    for (let round = 0; round < 1500; round++) {
      const { kept, indexedDB } = database(() => turns(chance(4)));
      globalThis.indexedDB = indexedDB;
      const store = createPluginStore("fixture");
      let version = "1";
      const parts = {
        "@/lib/manga/plugins/host-http": { assertSafeUrl: (url) => url },
        "@/lib/server/info": { harborServer: () => null },
        "./fetch-json": { fetchRepoJson: () => turns(1) },
        "./foreign": { isForeignFormat: () => false },
        "./manifest": {
          normalizeRepoUrl: (url) => url,
          repoUrlCandidates: (url) => [url],
          parseStreamRepoManifest: () => ({
            name: "A",
            entries: ["a", "b", "c"].map((id) => ({ id, version, enabled: true })),
          }),
          pluginIdFor: (_, id) => id,
        },
        "./install": { uninstallStreamPlugin: store.deletePlugin },
        "./store": {
          installedStreamPluginsSync: store.pluginsSync,
          saveStreamPlugin: store.savePlugin,
          changeStreamPlugin: store.changePlugin,
          saveStreamRepoRecord: store.saveRepo,
          deleteStreamRepoRecord: store.deleteRepo,
          loadStreamRepoRecords: store.loadRepos,
        },
        "./types": { PluginError: Error },
      };
      const lists = {};
      new Function("require", "exports", js)((id) => parts[id], lists);
      await lists.addStreamRepo(URL_A);
      for (const id of ["a", "b", "c"])
        await store.savePlugin({
          id,
          repoUrl: URL_A,
          repoName: "A",
          listed: true,
          repoDisabled: false,
          version: "1",
          updateVersion: null,
        });
      version = "2";
      const again = lists.refreshStreamRepo(URL_A);
      await turns(chance(22));
      // The whole list, or one extension of it.
      const all = round % 2 === 0;
      const gone = all ? ["a", "b", "c"] : ["b"];
      await (all ? lists.removeStreamRepo(URL_A) : store.deletePlugin("b"));
      await again;
      wrong.stored += gone.some((id) => kept.plugins.has(id));
      wrong.shown += store.pluginsSync().some((one) => gone.includes(one.id));
      if (all) continue;
      wrong.kept += store.pluginsSync().length !== 2;
      wrong.updates += store.pluginsSync().some((one) => one.updateVersion !== "2");
    }
  } finally {
    globalThis.indexedDB = original;
  }
  assert.deepEqual(wrong, { stored: 0, shown: 0, kept: 0, updates: 0 });
});
