// The light behind a title's page, while its picture is slow or never comes (12-27).
import * as React from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { GroundLight } = await import("../src/components/ground-light.tsx");
const { usePageLight } = await import("../src/lib/page-light.ts");
const { groundOf, layGround } = await import("../src/lib/theme-ground.ts");
const { THEME_PRESETS } = await import("../src/lib/theme.ts");

const root = document.documentElement;
const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const dots = (n: number) => ({ data: new Uint8ClampedArray(n) });
Object.assign(window.HTMLCanvasElement.prototype, {
  getContext: () => ({
    drawImage() {},
    putImageData() {},
    getImageData: () => dots(48 * 27 * 4),
    createImageData: (w: number, h: number) => dots(w * h * 4),
  }),
  toBlob: (done: (blob: Blob) => void) => done(new Blob(["x"], { type: "image/png" })),
});
let made = 0;
URL.createObjectURL = () => `blob:light-${++made}`;
Object.assign(globalThis, {
  createImageBitmap: async () => ({ close() {} }),
  Image: class { src = ""; decode = async () => {}; },
  // Pictures called "slow" never come.
  fetch: (url: string) =>
    /slow/.test(url)
      ? new Promise(() => {})
      : Promise.resolve(new Response(new Blob(["x"], { type: "image/png" }), { headers: { "content-type": "image/png" } })),
});

let show: (src?: string) => void = () => {};
function Page() {
  const [src, set] = React.useState<string>();
  show = set;
  usePageLight(src, true);
  return null;
}
const ground = groundOf("nord", THEME_PRESETS.nord.tokens)!;
const page = () => root.style.getPropertyValue("--ground-page");
const light = () => [...document.querySelectorAll<HTMLElement>(".ground-light > div")].at(-1)!.getAttribute("style") ?? "";
async function start() {
  layGround(root, ground);
  const view = await renderElement(<><Page /><GroundLight ground={ground} /></>);
  await act(() => show(`https://made.test/${made}.jpg`));
  await pause(900);
  assert.match(page(), /blob:light/);
  assert.match(light(), /blob:light/);
  return view;
}

test("a title whose picture is slow isn't lit by the title before it", async () => {
  const view = await start();
  await act(() => show("https://made.test/slow-1.jpg"));
  await pause(1700);
  assert.doesNotMatch(light(), /blob:/);
  assert.doesNotMatch(page(), /blob:/);
  await view.unmount();
});

test("the menu and the bars let go of the last picture together with the page", async () => {
  // With the fade on, the menu and the bars follow half a fade later.
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  root.removeAttribute("data-in-browser");
  const view = await start();
  await act(() => show(undefined));
  await pause(150);
  await act(() => show("https://made.test/slow-2.jpg"));
  await pause(700);
  assert.doesNotMatch(light(), /blob:/);
  assert.doesNotMatch(page(), /blob:/);
  await view.unmount();
});

test("a poster's colours stay a tint behind the dark words of a light theme", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/components/living-color.css", import.meta.url), "utf8");
  const share = Number(/data-theme-mode="light"\] \.living-color-blend \{\s*opacity: ([\d.]+)/.exec(css)?.[1] ?? 1);
  // The page #f6f6f7 under the lightest dark tone there is, with that theme's muted and quiet words.
  const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const page = 246 * (1 - share) + 20 * share;
  assert.ok((linear(page) + 0.05) / (linear(66) + 0.05) >= 4.5, `muted on ${page}`);
  assert.ok((linear(page) + 0.05) / (linear(115) + 0.05) >= 3, `quiet on ${page}`);
});
