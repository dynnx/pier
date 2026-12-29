import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  React,
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { recordChannelPlay } = await import("../src/lib/iptv/channel-stats.ts");
const { bpGuideOrder } = await import("../src/views/big-picture/bp-guide-order.ts");
const { useBpGuideHeld } = await import("../src/views/big-picture/use-bp-guide-held.ts");

const channels = Array.from({ length: 50 }, (_, i) => ({
  id: `s::${i}`, tvgId: null, name: `Channel ${i}`, logo: null, group: "Demo",
  url: `https://tv.example/${i}`, catchupSource: null, durationSec: null, attrs: {},
}));

test("a star or a third watch doesn't move the channels until the list is opened again", () => {
  let order: string[] = [];
  function Probe({ list, stars }: { list: string; stars: string[] }) {
    const held = useBpGuideHeld(list, new Set(stars));
    order = bpGuideOrder({
      channels, favoriteIds: held.stars, plays: held.plays,
      pinnedOrder: [], hiddenGroups: [], region: "", promoteNetworks: false,
    }).map((c) => c.id);
    return null;
  }
  const root = createRoot(document.getElementById("root")!);
  const show = (list: string, stars: string[]) => act(() => root.render(<Probe list={list} stars={stars} />));
  show("all", ["s::9"]);
  const first = order;
  assert.equal(first[0], "s::9");
  for (let i = 0; i < 3; i += 1) recordChannelPlay(channels[40]);
  show("all", ["s::9", "s::30"]);
  assert.deepEqual(order, first);
  show("group", ["s::9", "s::30"]);
  assert.deepEqual(order.slice(0, 4), ["s::9", "s::30", "s::40", "s::0"]);
  act(() => root.unmount());
});
