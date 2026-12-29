// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const TEXT = "This room is now open in another tab.";

function load(path, mocks) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  );
  const module = { exports: {} };
  new Function("require", "module", "exports", "document", outputText)(
    (id) => {
      if (!(id in mocks)) throw new Error(`unexpected import ${id}`);
      return mocks[id];
    },
    module,
    module.exports,
    mocks.document,
  );
  return module.exports;
}

function setup(hidden) {
  const page = Object.assign(new EventTarget(), { hidden });
  const said = [];
  const notice = load("lib/together/moved-notice.ts", {
    document: page,
    "@/components/lists/list-toast": { emitListToast: (...a) => said.push(a) },
    "@/lib/i18n": { t: (s) => s },
  });
  const { applyRoomEvent } = load("lib/together/provider-events.ts", {
    "./moved-notice": notice,
  });
  const nothing = () => {};
  const sinks = new Proxy({}, { get: () => nothing });
  const look = (h) => {
    page.hidden = h;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  return { said, look, event: (e) => applyRoomEvent(e, sinks) };
}

test("a tab in view says at once that its room went to another tab", () => {
  const h = setup(false);
  h.event({ kind: "moved-to-other-tab" });
  assert.deepEqual(h.said, [[TEXT]]);
});

test("a tab in the background says it once, when somebody looks at it again", () => {
  const h = setup(true);
  h.event({ kind: "moved-to-other-tab" });
  h.event({ kind: "moved-to-other-tab" });
  assert.deepEqual(h.said, []);
  h.look(false);
  h.look(true);
  h.look(false);
  assert.deepEqual(h.said, [[TEXT]]);
});

test("a tab that is back in the room meanwhile says nothing", () => {
  const h = setup(true);
  h.event({ kind: "moved-to-other-tab" });
  h.event({ kind: "snapshot", snapshot: { state: "disconnected", participants: [] } });
  h.event({ kind: "snapshot", snapshot: { state: "joined", participants: [] } });
  h.look(false);
  assert.deepEqual(h.said, []);
});

test("every language has the words", async () => {
  const langs = "ar de en es fr hi id it ja ko pl pt ru tr vi zh".split(" ");
  const seen = new Set();
  for (const l of langs) {
    const words = (await import(`../src/lib/i18n/locales/${l}/together-simple.ts`)).default[TEXT];
    assert.ok(words, l);
    seen.add(words);
  }
  assert.equal(seen.size, langs.length);
});
