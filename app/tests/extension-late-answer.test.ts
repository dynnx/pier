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

test("the late answer to a stopped worker never reaches the next one", async () => {
  const workers = [];
  class Worker {
    sent = [];
    constructor() {
      workers.push(this);
    }
    postMessage(m) {
      this.sent.push(m);
      if (m.type === "init") this.say({ type: "ready", meta: {} });
    }
    say(data) {
      this.onmessage({ data });
    }
    terminate() {}
  }
  const asked = {};
  const host = load(
    "lib/manga/plugins/worker-host.ts",
    {
      "@/lib/server/info": { harborServer: () => false },
      "./sandbox": { SANDBOX_SOURCE: "" },
      "./host-http": {
        TEXT_CHALLENGE_TIMEOUT: 1,
        runPluginHttp: (url) => new Promise((ok) => (asked[url] = ok)),
      },
      "./host-parse": {},
    },
    { Worker },
  );
  const w = new host.PluginWorker({ source: "" });
  const page = (id, url) => ({ type: "http", id, payload: { url, opts: {} } });
  const answers = (n) => workers[n].sent.filter((m) => m.type === "bridgeResult");
  const settle = () => new Promise((r) => setTimeout(r, 5));

  const a = w.call("streams", ["film A"], 60_000);
  await settle();
  workers[0].say(page("b1", "https://site/A"));
  await settle();
  workers[0].onerror();
  await assert.rejects(a);

  void w.call("streams", ["film B"], 60_000).catch(() => {});
  await settle();
  workers[1].say(page("b1", "https://site/B"));
  // The stopped one asks once more: that is not the new worker's business.
  workers[0].say(page("b2", "https://site/A2"));
  await settle();
  assert.equal(asked["https://site/A2"], undefined);
  asked["https://site/A"]("page of A");
  await settle();
  assert.deepEqual(answers(1), []);
  asked["https://site/B"]("page of B");
  await settle();
  assert.deepEqual(
    answers(1).map((m) => m.value),
    ["page of B"],
  );
  w.dispose();
});
