// A long list that is put away and shown again must hold the same card in the same place (BUG 79).
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { useLayoutEffect, useRef } from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const ROW = 320;
const GAP = 16;

// jsdom has no layout: every row is 320 high, the list 1000 wide, and nothing has a size while hidden.
let hidden = false;
let width = 1000;
const heightOf = (el: Element) => (hidden ? 0 : el.hasAttribute("data-index") ? ROW : 900);
const watchers = new Set<{ tell: (el: Element) => void; els: Set<Element> }>();
globalThis.ResizeObserver = class {
  els = new Set<Element>();
  tell: (el: Element) => void;
  constructor(callback: ResizeObserverCallback) {
    this.tell = (el) => {
      const size = [{ inlineSize: width, blockSize: heightOf(el) }];
      callback([{ target: el, borderBoxSize: size }] as never, this as never);
    };
    watchers.add(this);
  }
  observe(el: Element) {
    this.els.add(el);
  }
  unobserve(el: Element) {
    this.els.delete(el);
  }
  disconnect() {
    this.els.clear();
  }
} as never;
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IntersectionObserver = class {
  callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
  }
  observe(target: Element) {
    // As in a browser, the answer comes after the call.
    queueMicrotask(() => this.callback([{ target, isIntersecting: true }] as never, this as never));
  }
  unobserve() {}
  disconnect() {}
} as never;
const proto = HTMLElement.prototype;
Object.defineProperty(proto, "clientWidth", { get: () => (hidden ? 0 : width) });
Object.defineProperty(proto, "offsetWidth", { get: () => (hidden ? 0 : width) });
Object.defineProperty(proto, "offsetHeight", { get: () => (hidden ? 0 : 900) });
proto.getClientRects = () => (hidden ? [] : [{}]) as never;
proto.getBoundingClientRect = function () {
  return { top: 0, height: heightOf(this), width } as DOMRect;
};
proto.scrollTo = () => {};

const { VirtualGrid } = await import("../src/components/virtual-grid.tsx");
const { findAnchorOffset, onAnchorFinder } = await import("../src/lib/scroll-anchor.ts");

const settle = () =>
  act(async () => {
    for (const watcher of watchers) for (const el of watcher.els) watcher.tell(el);
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
const titles = Array.from({ length: 600 }, (_, i) => ({ id: `t${i}` }));

async function list(name = "watching") {
  const scroller = { current: document.createElement("div") };
  const page = await renderElement(
    <VirtualGrid
      items={titles}
      scrollRef={scroller}
      estimateRowHeight={390}
      minColumnWidth={150}
      gapX={16}
      gapY={GAP}
      getKey={(it) => it.id}
      anchorName={name}
      renderItem={(it) => <span>{it.id}</span>}
    />,
  );
  await settle();
  const height = () => {
    const box = document.querySelector<HTMLElement>("#root .relative");
    return Number.parseFloat(box?.style.height ?? "0");
  };
  return { page, scroller: scroller.current, height };
}

afterEach(() => {
  hidden = false;
  width = 1000;
  for (const watcher of watchers) watcher.els.clear();
});

test("rows keep their height while the page is put away", async () => {
  const { page, height } = await list();
  const before = height();
  const built = document.querySelectorAll("[data-index]").length;
  // 100 rows of six cards; the ones built are measured, the rest are guessed.
  assert.ok(built > 0 && built < 20, `${built} rows built`);
  assert.equal(before, built * (ROW + GAP) + (100 - built) * (390 + GAP));
  hidden = true;
  await settle();
  assert.equal(height(), before);
  hidden = false;
  await settle();
  assert.equal(height(), before);
  await page.unmount();
});

test("a card far down that isn't built yet is found by its name", async () => {
  const { page, scroller } = await list();
  assert.equal(document.querySelector('[data-scroll-anchor="watching:t594"]'), null);
  const built = document.querySelectorAll("[data-index]").length;
  assert.equal(
    findAnchorOffset(scroller, "watching:t594"),
    built * (ROW + GAP) + (99 - built) * (390 + GAP),
  );
  // Another list on the page may hold the same title.
  assert.equal(findAnchorOffset(scroller, "planned:t594"), null);
  assert.equal(findAnchorOffset(scroller, "watching:gone"), null);
  // Fewer cards fit in a row after the window got narrower.
  width = 500;
  await settle();
  const far = findAnchorOffset(scroller, "watching:t594");
  assert.ok(far !== null && far > 190 * ROW, String(far));
  await page.unmount();
  assert.equal(findAnchorOffset(scroller, "watching:t594"), null);
});

/** The list and the scroller it stands in, opened in one go, as when the page was dropped meanwhile. */
function WholePage({ onJoin }: { onJoin: () => void }) {
  const scroller = useRef<HTMLElement>(null);
  useLayoutEffect(() => onAnchorFinder(scroller.current!, onJoin), [onJoin]);
  return (
    <main ref={scroller}>
      <VirtualGrid
        items={titles}
        scrollRef={scroller}
        estimateRowHeight={390}
        minColumnWidth={150}
        getKey={(it) => it.id}
        anchorName="watching"
        renderItem={(it) => <span>{it.id}</span>}
      />
    </main>
  );
}

test("a list that opens together with its page can be asked too, and says so once", async () => {
  let joined = 0;
  const onJoin = () => void joined++;
  const page = await renderElement(<WholePage onJoin={onJoin} />);
  await settle();
  const scroller = document.querySelector("main")!;
  assert.ok((findAnchorOffset(scroller, "watching:t594") ?? 0) > 90 * ROW);
  assert.equal(joined, 1);
  await page.unmount();
  assert.equal(findAnchorOffset(scroller, "watching:t594"), null);
});
