import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import ts from "typescript";
import "./_localstorage-stub.ts";
import * as seasonAsk from "../src/lib/season-ask.ts";

function load(path: string, deps: Record<string, unknown>): Record<string, any> {
  const mod = { exports: {} as Record<string, any> };
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "module", "exports", code)(
    (name: string) => {
      assert.ok(name in deps, `Unexpected dependency ${name}`);
      return deps[name];
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test("the seasonal question waits for a page and is never over a player", async () => {
  const dom = new JSDOM("<!doctype html><div id='app'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  let view: { player: unknown; topKind: string } = { player: null, topKind: "home" };
  const icon = () => null;
  const { SeasonAskToast } = load("../src/components/season-ask-toast.tsx", {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": { Ghost: icon, Snowflake: icon, Sun: icon, X: icon },
    "@/hooks/use-local-day": { useLocalDay: () => new Date(2026, 11, 20) },
    "@/lib/i18n": { useT: () => (text: string) => text },
    "@/lib/onboarding": { useOnboarding: () => ({ onboarded: true }) },
    "@/lib/settings": {
      useSettings: () => ({ settings: { festiveSnow: false }, update: () => {} }),
    },
    "@/lib/view": { useView: () => view },
    "@/lib/season-ask": seasonAsk,
  });
  const root = createRoot(document.querySelector("#app")!);
  const asks = async (next: typeof view) => {
    view = next;
    await React.act(() => root.render(jsx.jsx(SeasonAskToast, {})));
    return document.querySelector("[data-season-ask]") !== null;
  };
  assert.equal(await asks({ player: null, topKind: "home" }), true);
  assert.equal(await asks({ player: { url: "x" }, topKind: "player" }), false, "a film");
  assert.equal(await asks({ player: null, topKind: "picker" }), false, "a film on its way");
  assert.equal(await asks({ player: null, topKind: "live" }), false, "live TV");
  assert.equal(await asks({ player: null, topKind: "vod" }), false, "films of a playlist");
  assert.equal(await asks({ player: null, topKind: "movies" }), true, "back on a page");
  await React.act(() => root.unmount());
  dom.window.close();
});
