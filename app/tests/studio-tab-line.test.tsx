import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { UnderlineTabs } from "../src/components/studio/tabs.tsx";

type Entry = { target: Element };
let watcher: { report: (entries: Entry[]) => void; seen: Set<Element> };
const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  CSS: { escape: (s: string) => s },
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    seen = new Set<Element>();
    constructor(report: (entries: Entry[]) => void) {
      watcher = { report, seen: this.seen };
    }
    observe(el: Element) {
      this.seen.add(el);
    }
    disconnect() {}
  },
});

// A tab is ten wide per letter, and starts where the one before it ends.
const width = (el: Element) => (el.textContent ?? "").length * 10;
Object.defineProperties(dom.window.HTMLElement.prototype, {
  offsetWidth: {
    get() {
      return width(this);
    },
  },
  offsetLeft: {
    get() {
      let left = 0;
      for (let el = this.previousElementSibling; el; el = el.previousElementSibling)
        left += width(el);
      return left;
    },
  },
  scrollWidth: { get: () => 400 },
  clientWidth: { get: () => 100 },
});

test("the line under a tab follows it when a count loads, and leaves the scrolling alone", async () => {
  const root = createRoot(document.getElementById("root")!);
  const show = (count?: number) =>
    act(async () =>
      root.render(
        <UnderlineTabs
          label="Live"
          value="two"
          onChange={() => {}}
          tabs={[
            { id: "one", label: "One", count },
            { id: "two", label: "Two" },
          ]}
        />,
      ),
    );
  const line = () => document.querySelector<HTMLElement>("span[aria-hidden]")!.style.transform;
  try {
    await show();
    assert.equal(line(), "translateX(30px)");
    const list = document.querySelector<HTMLElement>('[role="tablist"]')!;
    list.scrollLeft = 7;
    await show(250);
    const first = document.querySelector('[data-tab-id="one"]')!;
    assert.ok(watcher.seen.has(first), "each tab is watched");
    act(() => watcher.report([{ target: first }]));
    assert.equal(line(), "translateX(60px)");
    assert.equal(list.scrollLeft, 7);
  } finally {
    await act(async () => root.unmount());
  }
});
