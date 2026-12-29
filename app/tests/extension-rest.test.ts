// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("a stream plugin that was stood down gets another try after a while", () => {
  const real = Date.now;
  let now = 1_000_000_000;
  Date.now = () => now;
  try {
    const p = { id: "s", enabled: true, listed: true, autoPaused: true, pausedAt: now };
    const { runnableStreamPlugins } = load("lib/streams/plugins/runnable.ts", {
      "@/lib/addons-store/adult-filter": { adultContentHidden: () => false },
      "@/lib/addons-store/whole-order": {
        inWholeOrder: (items) => items,
        partPlace: () => null,
      },
      "@/lib/features/install": { getInstallFeatures: () => ({ plugins: true }) },
      "./extension/bridge": {},
      "./store": { installedStreamPluginsSync: () => [p] },
    });
    now += 60_000;
    assert.equal(runnableStreamPlugins().length, 0, "it rests first");
    now += 10 * 60_000;
    assert.equal(runnableStreamPlugins().length, 1);
    p.pausedAt = now + 60_000;
    assert.equal(runnableStreamPlugins().length, 1, "a clock put back never locks it out");
    delete p.pausedAt;
    assert.equal(runnableStreamPlugins().length, 1, "one from before this version");
    p.enabled = false;
    assert.equal(runnableStreamPlugins().length, 0);
  } finally {
    Date.now = real;
  }
});

test("a failure without a connection is not held against a stream plugin", async () => {
  let offline = true;
  let saved = { id: "s", name: "S", hash: "h", failures: 0, autoPaused: false };
  const runtime = load(
    "lib/streams/plugins/runtime.ts",
    {
      "@/lib/manga/plugins/worker-host": {
        PluginWorker: class {
          async call() {
            throw new Error("no answer");
          }
          dispose() {}
          pendingCalls() {
            return 0;
          }
        },
      },
      "@/lib/debug": { dwarn: () => {} },
      "@/lib/offline-mode": { isOffline: () => offline },
      "./extension/run": {},
      "./gate": { acquire: async () => {}, release: () => {} },
      "./native": {},
      "./provider-compat/prelude": { PRELUDE_VERSION: 1 },
      "./source": {
        lateSource: () => undefined,
        settingsFingerprint: () => "",
        workerPluginFor: (p) => p,
      },
      "./store": {
        streamPluginById: () => saved,
        changeStreamPlugin: async (_, change) => (saved = change(saved)),
      },
    },
    { setInterval: () => 1, clearInterval: () => {} },
  );
  const run = () =>
    runtime
      .runStreamPlugin(saved, { title: "Film" }, new AbortController().signal, 1000)
      .catch(() => {});
  for (let i = 0; i < 4; i++) await run();
  assert.equal(saved.failures, 0);
  offline = false;
  for (let i = 0; i < 3; i++) await run();
  assert.equal(saved.autoPaused, true);
  assert.ok(Math.abs(Date.now() - saved.pausedAt) < 5_000);
  runtime.disposeAllStreamPlugins();
});
