import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  React,
});

async function shown(tv: boolean, tell: (toast: any) => void) {
  const toast = await import("../src/components/lists/list-toast.tsx");
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(React.createElement(toast.ListToastHost, { tv })));
  await act(async () => tell(toast));
  const box = document.querySelector<HTMLElement>("[role=status],[role=alert]");
  const seen = box && {
    text: box.textContent,
    layer: Number(box.className.match(/ z-\[(\d+)\]/)?.[1]),
    center: box.className.includes("left-1/2"),
    buttons: box.querySelectorAll("button").length,
  };
  await act(async () => root.unmount());
  return seen;
}

test("the TV view shows the short messages too, in one place (BUG 546)", async () => {
  const tv = { layer: 1450, center: true, buttons: 0 };
  assert.deepEqual(await shown(true, (t) => t.emitListToast("Rating saved")), {
    text: "Rating saved",
    ...tv,
  });
  assert.deepEqual(await shown(true, (t) => t.emitListToast("Over the player", "error", "top")), {
    text: "Over the player",
    ...tv,
  });
  assert.deepEqual(await shown(true, (t) => t.emitListenAlongToast("Mo is listening")), {
    text: "Mo is listening",
    ...tv,
  });
  // The remote can't reach a button there.
  assert.deepEqual(await shown(true, (t) => t.emitUndoToast("Reminder removed", () => {})), {
    text: "Reminder removed",
    ...tv,
  });
});

test("Big Picture on a computer or in the browser shows them the same way", async () => {
  document.documentElement.setAttribute("data-big-picture", "true");
  const seen = await shown(false, (t) => t.emitListToast("Rating saved", "success", "top"));
  document.documentElement.removeAttribute("data-big-picture");
  assert.deepEqual(seen, { text: "Rating saved", layer: 1450, center: true, buttons: 0 });
});

test("on a computer they stay as they were", async () => {
  assert.deepEqual(await shown(false, (t) => t.emitUndoToast("Reminder removed", () => {})), {
    text: "Reminder removedUndo",
    layer: 260,
    center: true,
    buttons: 1,
  });
  assert.equal((await shown(false, (t) => t.emitListenAlongToast("Mo")))?.center, false);
  assert.equal((await shown(false, (t) => t.emitPlaybackToast("Full")))?.layer, 1450);
});
