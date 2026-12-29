// The video is a native surface under the page. A player in a title's page must have nothing painted
// over it, and only there; afterwards every part of the page looks as before.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act } from "./helpers/picker-dom.tsx";

Object.assign(globalThis, { MutationObserver: window.MutationObserver });
const { createElement, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { usePageSurface } = await import("../src/views/player/hooks/use-page-surface.ts");

type Box = [left: number, top: number, width: number, height: number];
let stageTop = 200;
let titleHeight = 600;
const boxes: Record<string, () => Box> = {
  stage: () => [100, stageTop, 800, 450],
  player: () => [100, stageTop, 800, 450],
  title: () => [0, 0, 1200, titleHeight],
  beside: () => [920, stageTop, 200, 450],
};
// jsdom keeps clip-path in the style attribute only.
const clipOf = (el: HTMLElement) =>
  /clip-path: ([^!]+)/.exec(el.getAttribute("style") ?? "")?.[1] ?? "";

const rect = ([left, top, width, height]: Box) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  return rect((boxes[this.id] ?? (() => [0, 0, 1200, 900]))());
};

const numbers = (text: string) => text.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
/** Whether this element's own background is painted at a point. */
function paints(el: HTMLElement, x: number, y: number): boolean {
  const box = el.getBoundingClientRect();
  if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return false;
  const clip = clipOf(el);
  if (clip.includes("evenodd")) {
    const [, hole] = clip.split("Z ");
    const [left, top, right, bottom] = numbers(hole);
    const [px, py] = [x - box.left, y - box.top];
    if (px >= left && px < right && py >= top && py < bottom) return false;
  }
  const color = getComputedStyle(el).backgroundColor;
  if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return true;
  const sizes = el.style.getPropertyValue("background-size").split(", ");
  if (sizes.length !== 4) return false;
  const places = el.style.getPropertyValue("background-position").split(", ");
  return sizes.some((size, i) => {
    const [w, h] = size
      .split(/ (?![^(]*\))/)
      .map((v, side) => (v.includes("100%") ? (side ? box.height : box.width) - (numbers(v)[1] ? Math.abs(numbers(v)[1]) : 0) : Number.parseFloat(v)));
    const [l, t] = places[i].split(" ").map(Number.parseFloat);
    return x >= box.left + l && x < box.left + l + w && y >= box.top + t && y < box.top + t + h;
  });
}
const over = (x: number, y: number) =>
  [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => paints(el, x, y)).map((el) => el.id);

const black = { backgroundColor: "rgb(0, 0, 0)" };
const gray = { backgroundColor: "rgb(20, 20, 24)" };
function Page({ on }: { on: boolean }) {
  const mount = useRef<HTMLDivElement>(null);
  usePageSurface(on, mount);
  return (
    <div id="app">
      <div id="lights" style={{ ...black, position: "fixed", zIndex: -30 }} />
      <div id="home" style={gray} />
      <div id="menu" style={{ ...gray, position: "fixed", zIndex: 60 }} />
      <div id="title" style={{ ...gray, position: "fixed", zIndex: 45, overflow: "hidden" }}>
        <div id="art" style={{ ...gray, position: "absolute" }} />
        <div id="grid" style={{ position: "relative" }}>
          <div id="stage" data-player-stage style={black}>
            <div id="player" ref={mount} />
          </div>
          <div id="beside" style={gray} />
        </div>
      </div>
    </div>
  );
}
// jsdom leaves the two halves of a removed background-position behind; a browser doesn't.
const styles = () =>
  [...document.querySelectorAll<HTMLElement>("body *")].map((el) =>
    (el.getAttribute("style") ?? "").replace(/ ?background-position-[xy]:[^;]+;/g, ""),
  );

test("nothing is painted over the video in a page, and the page around it stays whole", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("main")));
  const show = (on: boolean) => act(() => root.render(createElement(Page, { on })));
  await show(false);
  const before = styles();
  assert.ok(over(500, 400).includes("stage"), "the black stage covers it without a hole");
  await show(true);
  // The menu lies above the player and keeps its place there.
  assert.deepEqual(over(500, 400), ["menu"]);
  for (const [x, y] of [[50, 400], [1000, 400], [500, 199], [99, 200], [901, 590]])
    assert.ok(over(x, y).includes("title"), `the page is whole at ${x},${y}`);

  assert.ok(over(500, 620).includes("home"), "what the title's own window cuts off is no hole");

  titleHeight = 900;
  assert.ok(over(500, 700).includes("title"), "a page that grows is whole at once, with no move");
  await act(async () => {
    window.dispatchEvent(new window.Event("resize"));
    await new Promise((done) => setTimeout(done, 80));
  });
  assert.deepEqual(over(500, 620), ["menu"], "and the hole grows with it");

  // A color that fades would cover the video, or read as see-through when the hole is cut again.
  for (const id of ["title", "stage", "home"]) {
    const fades = getComputedStyle(document.getElementById(id)!).transitionProperty;
    assert.ok(fades && !/all|background|clip/.test(fades), `${id}: ${fades}`);
  }

  stageTop = -100;
  let told = 0;
  window.addEventListener("harbor:mpv-refresh-geom", () => told++);
  await act(async () => {
    window.dispatchEvent(new window.Event("scroll"));
    await new Promise((done) => setTimeout(done, 80));
  });
  assert.deepEqual(over(500, 100), ["menu"], "the hole goes along with the page");
  assert.ok(over(500, 500).includes("title"), "and is closed where the video was");
  assert.ok(told > 0, "the video is moved too");

  await show(false);
  assert.deepEqual(styles(), before);
  await act(() => root.unmount());
});

test("the player in a page uses it, and leaves the separate HDR window to the full player", () => {
  const code = readFileSync(new URL("../src/views/player.tsx", import.meta.url), "utf8");
  assert.match(code, /usePageSurface\(inPage && engine === "mpv" && embedActive, videoMountRef\)/);
  assert.match(code, /playerHdrStage: docked \|\| inPage \? "off"/);
});
