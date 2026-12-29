import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Element: dom.window.Element,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  KeyboardEvent: dom.window.KeyboardEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { AnchoredMenu } = await import("../src/components/anchored-menu.tsx");
const { MenuItem } = await import("../src/components/studio/overlay.tsx");

/** A 100 wide button at x 400, y 100 in a 1024 x 768 window, with a 240 wide menu on it. */
function open(direction: "ltr" | "rtl", top = 100) {
  function Page() {
    const anchor = React.useRef<HTMLButtonElement | null>(null);
    return (
      <>
        <button
          ref={(el) => {
            anchor.current = el;
            if (!el) return;
            el.style.direction = direction;
            el.getBoundingClientRect = () => new dom.window.DOMRect(400, top, 100, 40);
          }}
        />
        <AnchoredMenu anchorRef={anchor} open onClose={() => {}} width={240}>
          <button>Row</button>
        </AnchoredMenu>
      </>
    );
  }
  const root = createRoot(document.getElementById("root")!);
  act(() => root.render(<Page />));
  const menu = document.querySelector<HTMLElement>("[data-popover-menu]")!;
  const at = {
    left: Number.parseFloat(menu.style.left),
    origin: menu.style.getPropertyValue("--menu-origin"),
  };
  act(() => root.unmount());
  return at;
}
(dom.window as unknown as { DOMRect: unknown }).DOMRect ??= class {
  left: number;
  top: number;
  right: number;
  bottom: number;
  constructor(
    x: number,
    y: number,
    public width: number,
    public height: number,
  ) {
    this.left = x;
    this.top = y;
    this.right = x + width;
    this.bottom = y + height;
  }
};

test("a menu starts at its button's left edge, and at its right edge in a right-to-left language", () => {
  assert.equal(open("ltr").left, 400);
  assert.equal(open("rtl").left, 260);
});

test("a menu grows out of its button", () => {
  assert.equal(open("ltr").origin, "50px top");
  assert.equal(open("rtl").origin, "190px top");
});

test("a long menu label wraps instead of being cut off", () => {
  const root = createRoot(document.getElementById("root")!);
  act(() => root.render(<MenuItem label="Aus Weiterschauen entfernen" onSelect={() => {}} />));
  const row = document.querySelector("#root button")!;
  assert.ok(!row.querySelector(".truncate"));
  assert.match(row.className, /min-h-9/);
  act(() => root.unmount());
});

test("bars that stay in view and menus have one recipe each", () => {
  const css = readFileSync(new URL("../src/themes/studio/studio.css", import.meta.url), "utf8");
  assert.equal(css.match(/radial-gradient\(ellipse 70% 75% at 8% 4%/g)?.length, 1);
  const living = readFileSync(
    new URL("../src/components/living-color.css", import.meta.url),
    "utf8",
  );
  // The bar's blend is the page's own, spot for spot.
  for (const spot of css.match(/radial-gradient\(ellipse [^,]+/g)!)
    assert.ok(living.includes(spot), spot);
});
