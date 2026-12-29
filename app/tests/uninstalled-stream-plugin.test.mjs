import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { createPluginStore } from "../src/lib/manga/plugins/store-factory.ts";
import { database, settle } from "./fixtures/plugin-database.mjs";

function load(file, parts, globals = {}) {
  const url = new URL(`../src/lib/streams/plugins/${file}`, import.meta.url);
  const js = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", ...Object.keys(globals), js)(
    (id) => parts[id] ?? {},
    exports,
    ...Object.values(globals),
  );
  return exports;
}

const ASKED = [{ type: "text", key: "pass", isPassword: true }];
const DOINGS = {
  "switched off": (p) => p.setStreamPluginEnabled("x", false),
  "set up": (p) => p.saveStreamPluginSettings("x", { pass: "made-up", place: "here" }, ASKED),
  changed: (p) => p.patchStreamPlugin("x", { limitHosts: true }),
  "put back a version": (p) => p.revertPlugin("x"),
  "failed once more": (p) => p.run(new Error("no answer")),
  "answered again": (p) => p.run(null),
};
const AFTER = {
  "switched off": { enabled: false, failures: 0 },
  "set up": { settingsValues: { place: "here" }, secretKeys: ["pass", "old"] },
  changed: { limitHosts: true },
  "put back a version": { version: "1", updateVersion: "2", previous: null },
  "failed once more": { failures: 2, autoPaused: false },
  "answered again": { failures: 0, autoPaused: false },
};

async function plugin() {
  const { rows, indexedDB } = database();
  globalThis.indexedDB = indexedDB;
  const held = createPluginStore("fixture");
  const secrets = new Map([["s.x.old", "made-up"]]);
  await held.savePlugin({
    id: "x",
    enabled: true,
    failures: 1,
    autoPaused: false,
    version: "2",
    previous: { version: "1", code: "", hash: "h" },
    settingsValues: {},
    secretKeys: ["old"],
  });
  const store = {
    streamPluginById: (id) => held.pluginsSync().find((one) => one.id === id),
    saveStreamPlugin: held.savePlugin,
    changeStreamPlugin: held.changePlugin,
    deleteStreamPlugin: held.deletePlugin,
  };
  const install = load("install.ts", {
    "./store": store,
    "./runtime": { disposeStreamPlugin() {} },
    "./source": { SECRET_PREFIX: "s" },
    "@/lib/secret-store": {
      setSecret: (key, value) => (value === null ? secrets.delete(key) : secrets.set(key, value)),
    },
  });
  let failure = null;
  const runtime = load(
    "runtime.ts",
    {
      "./store": store,
      "@/lib/manga/plugins/worker-host": {
        PluginWorker: class {
          async call() {
            if (failure) throw failure;
            return [];
          }
          dispose() {}
          pendingCalls() {
            return 0;
          }
        },
      },
      "@/lib/debug": { dwarn: () => {} },
      "@/lib/offline-mode": { isOffline: () => false },
      "./gate": { acquire: async () => {}, release: () => {} },
      "./source": { lateSource() {}, settingsFingerprint: () => "", workerPluginFor: (p) => p },
    },
    { setInterval: () => 1, clearInterval: () => {} },
  );
  const run = async (error) => {
    failure = error;
    const now = store.streamPluginById("x");
    await runtime.runStreamPlugin(now, {}, new AbortController().signal, 1000).catch(() => {});
  };
  return { ...install, run, rows, secrets, now: () => store.streamPluginById("x") };
}

for (const [name, act] of Object.entries(DOINGS)) {
  test(`an extension ${name} just as it is uninstalled stays uninstalled`, async () => {
    const original = globalThis.indexedDB;
    try {
      for (const first of ["uninstall", "act"]) {
        const p = await plugin();
        const both = [() => p.uninstallStreamPlugin("x"), () => act(p)];
        if (first === "act") both.reverse();
        await Promise.all(both.map((one) => one()));
        await settle();
        assert.equal(p.now(), undefined, `${first} first`);
        assert.equal(p.rows.size, 0, `${first} first`);
        assert.equal(p.secrets.size, 0, `${first} first`);
      }
      const p = await plugin();
      await act(p);
      await settle();
      const now = p.now();
      for (const [key, value] of Object.entries(AFTER[name])) assert.deepEqual(now[key], value, key);
      assert.deepEqual(p.rows.get("x"), now);
    } finally {
      globalThis.indexedDB = original;
    }
  });
}

/** The Streams list on top of the real install code and store, with a stop at every download. */
async function updating(format) {
  const { rows, indexedDB } = database();
  globalThis.indexedDB = indexedDB;
  const held = createPluginStore("fixture");
  const secrets = new Map([["s.x.old", "made-up"]]);
  const files = new Set(["files"]);
  const android = format === "android-extension";
  const entry = {
    id: "x",
    name: "X",
    version: "2",
    format,
    entry: "https://a.example/x",
    icon: "i",
    enabled: true,
  };
  const store = {
    streamPluginById: (id) => held.pluginsSync().find((one) => one.id === id),
    saveStreamPlugin: held.savePlugin,
    changeStreamPlugin: held.changePlugin,
    deleteStreamPlugin: held.deletePlugin,
  };
  const p = { at: async () => {}, code: "new", rows, secrets, files, android };
  class PluginError extends Error {}
  const install = load("install.ts", {
    "./store": store,
    "./types": { PluginError },
    "./manifest": { pluginIdFor: (_url, id) => id },
    "./foreign": { isForeignFormat: () => false },
    "./runtime": { disposeStreamPlugin() {} },
    "./source": { SECRET_PREFIX: "s", workerPluginFor: (one) => one, lateSource() {} },
    "./native": {
      requireAndroidExtensions: async () => {},
      installNativeArchive: async () => {
        files.add("files");
        await p.at("files");
        return { extensionId: "files" };
      },
      uninstallNativeExtension: async (id) => void files.delete(id),
    },
    "@/lib/manga/plugins/host-http": { assertSafeUrl: (url) => url },
    "@/lib/manga/plugins/worker-host": {
      PluginWorker: class {
        async meta() {
          return { methods: ["streams"] };
        }
        dispose() {}
      },
    },
    "@/lib/digest": { sha256Hex: async (data) => (typeof data === "string" ? data : `${data}`) },
    "@/lib/safe-fetch": {
      safeFetch: async () => {
        const code = p.code;
        await p.at("code");
        return new Response(code);
      },
      safeFetchBytes: async () => {
        const code = p.code;
        await p.at("code");
        return new Response(code);
      },
      safeFetchBase64: async () => {
        await p.at("icon");
        return { ok: true, headers: { "content-type": "image/png" }, body: "bmV3" };
      },
    },
    "@/lib/secret-store": {
      setSecret: (key, value) => (value === null ? secrets.delete(key) : secrets.set(key, value)),
    },
  });
  const { streamKind } = load("../../plugins/kinds/stream.ts", {
    "@/lib/streams/plugins": {
      ...install,
      streamPluginById: store.streamPluginById,
      streamRepoByUrl: () => undefined,
      refreshStreamRepo: async () => {
        await p.at("list");
        return { url: "r", name: "R", entries: [entry] };
      },
    },
    "@/lib/streams/plugins/install": install,
    "@/lib/streams/plugins/store": store,
    "@/lib/streams/plugins/types": { PluginError },
    "./seanime-manga": { isSeanimeMangaId: () => false },
  });
  const first = {
    id: "x",
    entryId: "x",
    repoUrl: "r",
    name: "X",
    format,
    enabled: true,
    version: "1",
    code: "old",
    hash: "old",
    native: android ? { extensionId: "files" } : null,
    previous: android ? null : { version: "0", code: "older", hash: "older" },
    settingsValues: { place: "there" },
    secretKeys: ["old"],
    learnedHosts: [],
    limitHosts: false,
    installedAt: 7,
  };
  await held.savePlugin(first);
  return Object.assign(p, install, {
    now: () => store.streamPluginById("x"),
    update: () => streamKind.update("x"),
    install: () => streamKind.install("r", "x"),
  });
}

/** Does something once, at one of the stops: to its end, or only begun. */
const once = (p, stop, act, wait) => {
  p.at = async (here) => {
    if (here !== stop) return;
    p.at = async () => {};
    const done = act(p);
    if (wait) await done;
  };
};

const FORMATS = {
  javascript: ["list", "code", "icon"],
  "android-extension": ["list", "code", "icon", "files"],
};
const eachStop = async (format, act, check) => {
  const original = globalThis.indexedDB;
  try {
    for (const stop of FORMATS[format])
      for (const wait of [true, false]) {
        const p = await updating(format);
        once(p, stop, act, wait);
        await p.update();
        await settle();
        check(p, `${stop}, ${wait ? "finished" : "begun"}`);
        assert.deepEqual(p.rows.get("x"), p.now(), "kept as shown");
      }
  } finally {
    globalThis.indexedDB = original;
  }
};

for (const format of Object.keys(FORMATS)) {
  const android = format === "android-extension";

  test(`${format}: uninstalled during its update stays uninstalled, with nothing left`, () =>
    eachStop(
      format,
      (p) => p.uninstallStreamPlugin("x"),
      (p, when) => {
        assert.equal(p.now(), undefined, when);
        assert.equal(p.rows.size, 0, when);
        assert.equal(p.secrets.size, 0, when);
        if (android) assert.equal(p.files.size, 0, when);
      },
    ));

  test(`${format}: switched off during its update stays off, with the new code`, () =>
    eachStop(
      format,
      (p) => p.setStreamPluginEnabled("x", false),
      (p, when) => {
        assert.equal(p.now().enabled, false, when);
        assert.equal(p.now().version, "2", when);
      },
    ));

  test(`${format}: set up during its update keeps what was filled in, with the new code`, () =>
    eachStop(
      format,
      (p) => p.saveStreamPluginSettings("x", { pass: "made-up", place: "here" }, ASKED),
      (p, when) => {
        assert.deepEqual(p.now().settingsValues, { place: "here" }, when);
        assert.deepEqual(p.now().secretKeys, ["pass", "old"], when);
        assert.equal(p.secrets.size, 2, when);
        assert.equal(p.now().version, "2", when);
      },
    ));

  test(`${format}: an update that fails halfway changes nothing`, async () => {
    const original = globalThis.indexedDB;
    try {
      for (const stop of ["list", "code", ...(android ? ["files"] : [])]) {
        const p = await updating(format);
        const before = p.now();
        p.at = async (here) => {
          if (here === stop) throw new Error("no connection");
        };
        await assert.rejects(p.update());
        assert.equal(p.now(), before, stop);
        assert.equal(p.rows.get("x"), before, stop);
      }
    } finally {
      globalThis.indexedDB = original;
    }
  });

  test(`${format}: an update and a first install go as before`, async () => {
    const original = globalThis.indexedDB;
    try {
      const p = await updating(format);
      await p.update();
      const now = p.now();
      assert.equal(now.version, "2");
      assert.equal(now.previous?.version, android ? undefined : "1");
      assert.equal(now.icon, "data:image/png;base64,bmV3");
      assert.equal(now.installedAt, 7);
      assert.deepEqual(now.settingsValues, { place: "there" });
      await p.uninstallStreamPlugin("x");
      await p.install();
      assert.equal(p.now().version, "2");
      assert.equal(p.now().enabled, true);
      assert.equal(p.now().previous, null);
      assert.deepEqual(p.now().secretKeys, []);
      assert.deepEqual(p.rows.get("x"), p.now());
      assert.equal(p.files.size, 1);
    } finally {
      globalThis.indexedDB = original;
    }
  });
}

test("a version put back during an update stays", () =>
  eachStop(
    "javascript",
    (p) => p.revertPlugin("x"),
    (p, when) => {
      assert.equal(p.now().version, "0", when);
      assert.equal(p.now().code, "older", when);
    },
  ));

test("a second update at the same time leaves the first one's result", () =>
  eachStop(
    "javascript",
    (p) => p.update(),
    (p, when) => {
      assert.equal(p.now().version, "2", when);
      assert.equal(p.now().previous.version, "1", when);
    },
  ));

test("android-extension: uninstalled and installed again during its update keeps its files", async () => {
  const original = globalThis.indexedDB;
  try {
    for (const stop of FORMATS["android-extension"])
      for (const wait of [true, false]) {
        const p = await updating("android-extension");
        let again;
        const act = async () => {
          await p.uninstallStreamPlugin("x");
          again = p.install();
          // The new one is held up once its files are in.
          p.at = async (here) => {
            if (here === "files") await settle();
          };
          await settle();
        };
        once(p, stop, act, wait);
        await p.update();
        await settle();
        await again;
        assert.equal(p.now().version, "2", stop);
        assert.equal(p.now().enabled, true, stop);
        assert.equal(p.files.size, 1, stop);
        assert.deepEqual(p.now().secretKeys, [], stop);
        assert.deepEqual(p.rows.get("x"), p.now(), stop);
      }
  } finally {
    globalThis.indexedDB = original;
  }
});
