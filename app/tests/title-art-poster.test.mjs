import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { createRoot } from "react-dom/client";

test("a poster shows what was chosen for its title, and the usual one when that fails", async () => {
  const dom = new JSDOM("<div id='app'></div>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(dom.window.HTMLImageElement.prototype, "complete", { get: () => true });
  const asked = [];
  const chosen = { "tt1:poster": "own.jpg", "tt1:backdrop": "wide.jpg", "7:poster": "wrong.jpg" };
  const mocks = {
    react: React,
    "react/jsx-runtime": jsx,
    "@/lib/title-art": {
      useTitleArt: (id, field) => {
        asked.push([id, field]);
        return chosen[`${id}:${field}`];
      },
    },
    "./row": {
      ScrollRootContext: React.createContext(null),
      resolveRowScrollRoot: () => undefined,
    },
    "@/lib/settings": { useSettings: () => ({ settings: { posterQuality: "max" } }) },
    "@/lib/img-size": { qualityMultiplier: () => 0, nativePosterThumbnailWidth: () => undefined },
    "@/lib/visibility": { observeWithin: () => () => {}, observeResize: () => () => {} },
    "@/lib/render-cause": { recordRenderCause: () => {}, noteProbe: () => {} },
    "@/lib/remote-image-proxy": { useProxiedImageSrc: (url) => url },
  };
  const source = ts.transpileModule(
    readFileSync(new URL("../src/components/poster.tsx", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
  ).outputText;
  const exports = {};
  new Function("require", "exports", source)((name) => mocks[name] ?? {}, exports);
  const root = createRoot(document.querySelector("#app"));
  const show = async (props) => {
    await React.act(() =>
      root.render(
        React.createElement(exports.Poster, {
          key: props.seed + props.ratio,
          preferDirect: true,
          ...props,
        }),
      ),
    );
    return document.querySelector(".harbor-poster-img").getAttribute("src");
  };
  assert.equal(await show({ src: "usual.jpg", seed: "tt1", ratio: "portrait" }), "own.jpg");
  assert.equal(await show({ src: "usual.jpg", seed: "tt1", ratio: "landscape" }), "wide.jpg");
  assert.equal(await show({ src: "usual.jpg", seed: "tt2", ratio: "portrait" }), "usual.jpg");
  // A bare number may be a person or a volume.
  assert.equal(await show({ src: "usual.jpg", seed: "7", ratio: "portrait" }), "usual.jpg");

  await show({ src: "usual.jpg", seed: "tt1", ratio: "portrait" });
  for (let i = 0; i < 4; i++)
    await React.act(() =>
      document.querySelector(".harbor-poster-img")?.dispatchEvent(new dom.window.Event("error")),
    );
  assert.notEqual(document.querySelector(".harbor-poster-img")?.getAttribute("src"), "own.jpg");
  await React.act(() => root.unmount());
});
