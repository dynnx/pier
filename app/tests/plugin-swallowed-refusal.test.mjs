import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

/** The real runner around a made-up add-on whose requests end in `results`, and which hands back
 * `streams` whatever became of them. */
async function asked(runs) {
  const js = ts.transpileModule(readFileSync("src/lib/streams/plugins/runtime.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let run = 0;
  class PluginWorker {
    constructor(_plugin, opts) {
      this.opts = opts;
    }
    async call() {
      const { results, streams = [] } = runs[run++];
      for (const one of results)
        this.opts.onHttpResult?.(typeof one === "number" ? { answer: { status: one } } : one);
      return streams;
    }
    pendingCalls = () => 0;
    dispose() {}
  }
  const parts = {
    "@/lib/manga/plugins/worker-host": { PluginWorker },
    "@/lib/offline-mode": { isOffline: () => false },
    "./gate": { acquire: async () => {}, release: () => {} },
    "./source": {
      lateSource: () => undefined,
      settingsFingerprint: () => "",
      workerPluginFor: (p) => p,
    },
    "./store": { streamPluginById: () => null, changeStreamPlugin: async () => {} },
  };
  const exports = {};
  new Function("require", "exports", "setInterval", js)((id) => parts[id] ?? {}, exports, () => 0);
  const plugin = { id: "x", hash: "h", name: "x", format: "seanime-stream" };
  const kept = [];
  for (const _ of runs) {
    await exports.runStreamPlugin(plugin, { title: "T" }, new AbortController().signal, 1000);
    kept.push(exports.pluginHealth("x").lastSkip);
  }
  return kept;
}

test("an empty answer after nothing but refusals names the refusal", async () => {
  const [refused, lost] = await asked([
    { results: [403, 403] },
    { results: [{ error: new Error("reset") }] },
  ]);
  assert.match(refused, /403/);
  assert.match(lost, /reset/);
});

test("a site that answered, or only lacks the title, is not blamed", async () => {
  assert.deepEqual(
    await asked([
      { results: [503, 200] },
      { results: [404] },
      { results: [] },
      { results: [403], streams: [{}] },
      { results: [{ error: new Error("scheme not allowed: magnet:") }] },
      { results: [{ error: new TypeError("Invalid URL") }] },
    ]),
    [null, null, null, null, null, null],
  );
});

test("an earlier answer does not hide a later refusal, nor the other way round", async () => {
  const [first, second, third] = await asked([
    { results: [200] },
    { results: [429] },
    { results: [] },
  ]);
  assert.equal(first, null);
  assert.match(second, /429/);
  assert.equal(third, null);
});
