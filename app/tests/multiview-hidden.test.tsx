import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', {
  url: "https://fixture.invalid",
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  window: dom.window,
  self: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  CustomEvent: dom.window.CustomEvent,
  Element: dom.window.Element,
  Node: dom.window.Node,
  HTMLElement: dom.window.HTMLElement,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
});

const { MultiviewView } = await import("../src/views/multiview.tsx");
const { queueForMultiview, useMultiviewStore, lastMultiviewChannels } =
  await import("../src/lib/multiview/store.ts");

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a hidden Multiview page comes to rest", async () => {
  const root = createRoot(document.getElementById("root")!);
  let renders = 0;
  const page = (active: boolean) => (
    <React.Profiler id="multiview" onRender={() => renders++}>
      <MultiviewView
        channels={[]}
        epg={null}
        active={active}
        sources={[]}
        playlists={new Map()}
        loading={false}
      />
    </React.Profiler>
  );
  root.render(page(true));
  await pause(200);
  root.render(page(false));
  await pause(200);
  const settled = renders;
  await pause(300);
  root.unmount();
  assert.equal(renders, settled, "nothing changes, so nothing is drawn again");
});

test("the last channels come back with room for all of them", async () => {
  localStorage.setItem("harbor.multiview.layout", "2");
  const holder = document.createElement("div");
  let store!: ReturnType<typeof useMultiviewStore>;
  const Probe = () => {
    store = useMultiviewStore();
    return null;
  };
  const visit = async (what: () => void) => {
    const root = createRoot(holder);
    root.render(<Probe />);
    await pause(50);
    what();
    await pause(50);
    const seen = { layout: store.layout, on: store.slots.filter(Boolean).length };
    root.unmount();
    return seen;
  };
  for (const at of [1, 2, 3, 4])
    queueForMultiview({ name: `Channel ${at}`, url: `https://fixture.invalid/${at}` });
  assert.deepEqual(await visit(() => store.takeQueued()), { layout: "2x2", on: 4 });
  assert.equal(lastMultiviewChannels().filter(Boolean).length, 4);
  assert.deepEqual(await visit(() => store.openLast()), { layout: "2x2", on: 4 });
});
