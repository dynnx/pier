import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true,
});
class NoResize {
  observe() {}
  disconnect() {}
}
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  CSS: { escape: (text: string) => text },
  ResizeObserver: NoResize,
  Element: dom.window.Element,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  HTMLButtonElement: dom.window.HTMLButtonElement,
  KeyboardEvent: dom.window.KeyboardEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
});
// jsdom draws nothing: every `data-x` / `data-y` element gets a box of its own.
dom.window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  const all = [...document.querySelectorAll("button")];
  const at = Math.max(0, all.indexOf(this as HTMLButtonElement));
  const below = this.id === "below";
  const x = below ? 0 : at * 100;
  const y = below ? 200 : 0;
  return { x, y, left: x, top: y, right: x + 80, bottom: y + 40, width: 80, height: 40 } as DOMRect;
};
dom.window.HTMLElement.prototype.getClientRects = function (this: HTMLElement) {
  return [this.getBoundingClientRect()] as unknown as DOMRectList;
};
dom.window.HTMLElement.prototype.scrollIntoView = () => {};

const { useKeyboardNavigation } = await import("../src/lib/keyboard-navigation.ts");
const { UnderlineTabs } = await import("../src/components/studio/tabs.tsx");
const { MenuItem, Popover } = await import("../src/components/studio/overlay.tsx");
const { enterMenuWhenShown, menuStep } = await import("../src/components/studio/menu-keys.ts");

async function press(key: string) {
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}
const frame = () => act(async () => new Promise<void>((done) => setTimeout(done, 40)));
const focused = () => document.activeElement?.id || document.activeElement?.textContent;

for (const mirrored of [false, true])
  test(`arrows go from tab to tab and off the tabs, without opening any (${mirrored ? "right to left" : "left to right"})`, async () => {
    const [onward, back] = mirrored ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
    const opened: string[] = [];
    function Page() {
      useKeyboardNavigation({ enabled: true, wrap: false, onBack: () => false });
      return (
        <div style={{ direction: mirrored ? "rtl" : "ltr" }}>
          <UnderlineTabs
            tabs={[
              { id: "one", label: "one" },
              { id: "two", label: "two" },
            ]}
            value="one"
            onChange={(id) => opened.push(id)}
          />
          <button id="below">below</button>
        </div>
      );
    }
    const root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<Page />));
    try {
      act(() => document.querySelector<HTMLElement>('[data-tab-id="one"]')!.focus());
      await press(onward);
      assert.equal(focused(), "two");
      await press(back);
      assert.equal(focused(), "one");
      await press("ArrowDown");
      assert.equal(focused(), "below");
      assert.deepEqual(opened, []);
    } finally {
      await act(async () => root.unmount());
    }
  });

test("a menu step goes round, and other keys are left alone", () => {
  assert.equal(menuStep("ArrowDown", 2, 3), 0);
  assert.equal(menuStep("ArrowUp", 0, 3), 2);
  assert.equal(menuStep("ArrowDown", -1, 3), 0);
  assert.equal(menuStep("End", 0, 3), 2);
  assert.equal(menuStep("ArrowLeft", 0, 3), null);
  assert.equal(menuStep("ArrowDown", -1, 0), null);
});

for (const wrapped of [false, true])
  test(`a menu opened from the keyboard is walked with arrows and gives its place back${wrapped ? " (button in a wrapper)" : ""}`, async () => {
    const picked: string[] = [];
    function Page() {
      const anchor = React.useRef<HTMLButtonElement & HTMLSpanElement>(null);
      const [open, setOpen] = React.useState(false);
      useKeyboardNavigation({ enabled: true, wrap: false, onBack: () => false });
      const item = (id: string, disabled = false) => (
        <MenuItem
          label={id}
          disabled={disabled}
          onSelect={() => {
            picked.push(id);
            setOpen(false);
          }}
        />
      );
      return (
        <>
          <span ref={wrapped ? anchor : undefined}>
            <button id="more" ref={wrapped ? undefined : anchor} onClick={() => setOpen(true)}>
              more
            </button>
          </span>
          <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)}>
            {item("a")}
            {item("off", true)}
            {item("b")}
          </Popover>
        </>
      );
    }
    const root = createRoot(document.getElementById("root")!);
    await act(async () => root.render(<Page />));
    // jsdom knows no way in; the page was reached by keyboard here.
    const matches = dom.window.Element.prototype.matches;
    dom.window.Element.prototype.matches = function (selector: string) {
      return matches.call(this, selector.replaceAll(":focus-visible", ":focus"));
    };
    try {
      const more = document.getElementById("more")!;
      act(() => more.focus());
      act(() => more.click());
      await frame();
      assert.equal(focused(), "a");
      await press("ArrowDown");
      assert.equal(focused(), "b", "what can't be chosen is passed by");
      await press("ArrowDown");
      assert.equal(focused(), "a");
      act(() => (document.activeElement as HTMLElement).click());
      await frame();
      assert.deepEqual(picked, ["a"]);
      assert.equal(focused(), "more");
    } finally {
      dom.window.Element.prototype.matches = matches;
      await act(async () => root.unmount());
    }
  });

test("arrows go into a menu opened by mouse, and Tab leaves it for its button", async () => {
  function Page() {
    const anchor = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    useKeyboardNavigation({ enabled: true, wrap: false, onBack: () => false });
    return (
      <>
        <button id="more" ref={anchor} onClick={() => setOpen(true)}>
          more
        </button>
        <button id="below">below</button>
        <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)}>
          <MenuItem label="a" onSelect={() => {}} />
          <MenuItem label="b" onSelect={() => {}} />
        </Popover>
      </>
    );
  }
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Page />));
  const more = document.getElementById("more")!;
  const open = async () => {
    act(() => more.focus());
    act(() => more.click());
    await frame();
    assert.equal(focused(), "more", "a click leaves the focus where it was");
  };
  try {
    await open();
    await press("ArrowDown");
    assert.equal(focused(), "a");
    await press("Tab");
    assert.equal(document.querySelector('[role="menu"]'), null);
    assert.equal(focused(), "more");
    await open();
    await press("ArrowUp");
    assert.equal(focused(), "b");
  } finally {
    await act(async () => root.unmount());
  }
});

test("a menu that is still hidden on its first frames is entered once it shows", async () => {
  const menu = document.createElement("div");
  menu.innerHTML = '<div><button role="menuitem">first</button></div>';
  menu.style.visibility = "hidden";
  const more = document.createElement("button");
  document.body.append(more, menu);
  const matches = dom.window.Element.prototype.matches;
  dom.window.Element.prototype.matches = function (selector: string) {
    return matches.call(this, selector.replaceAll(":focus-visible", ":focus"));
  };
  try {
    more.focus();
    const stop = enterMenuWhenShown(menu);
    await frame();
    assert.equal(document.activeElement, more);
    // An item in a list inside the menu shows a frame after the menu itself.
    const list = menu.firstElementChild as HTMLElement;
    list.style.visibility = "hidden";
    menu.style.visibility = "";
    await frame();
    assert.equal(document.activeElement, more);
    list.style.visibility = "";
    await frame();
    assert.equal(focused(), "first");
    stop();
  } finally {
    dom.window.Element.prototype.matches = matches;
    menu.remove();
    more.remove();
  }
});
