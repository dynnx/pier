import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom";

const { LeaveOnEscape } = await import("../src/views/play-picker/leave-on-escape.tsx");
const escape = (more = {}) =>
  act(() =>
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...more }),
    ),
  );

test("Escape leaves the source list, but closes what lies over it first", async () => {
  let left = 0;
  const { unmount } = await renderElement(<LeaveOnEscape onLeave={() => left++} />);
  await escape({ repeat: true });
  assert.equal(left, 0, "a held key");
  await escape();
  assert.equal(left, 1);

  // An open window that closes on the same press, before the list hears of it.
  const over = document.body.appendChild(document.createElement("div"));
  over.setAttribute("role", "dialog");
  const close = () => over.remove();
  window.addEventListener("keydown", close, { once: true });
  document.addEventListener("keydown", close, { once: true });
  await escape();
  assert.equal(left, 1, "only the window");
  await escape();
  assert.equal(left, 2);

  let closed = 0;
  const menu = document.body.appendChild(document.createElement("button"));
  menu.setAttribute("data-menu-closer", "");
  menu.onclick = () => (closed++, menu.remove());
  await escape();
  assert.deepEqual([left, closed], [2, 1], "an open menu of the list");

  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  await escape();
  assert.equal(left, 2, "someone who types");
  field.remove();
  await unmount();
  await escape();
  assert.equal(left, 2);
});

test("over a page with a player its own panels do not hold Escape back, what opens later does", async () => {
  let left = 0;
  const under = document.body.appendChild(document.createElement("div"));
  under.setAttribute("role", "dialog");
  const layer = document.body.appendChild(document.createElement("div"));
  layer.setAttribute("data-popover-menu", "");
  layer.appendChild(document.createElement("main")).setAttribute("data-source-page", "");
  const { unmount } = await renderElement(<LeaveOnEscape overPage onLeave={() => left++} />);
  await escape();
  assert.equal(left, 1);
  const over = document.body.appendChild(document.createElement("div"));
  over.setAttribute("role", "menu");
  await escape();
  assert.equal(left, 1, "a menu over the list");
  for (const el of [over, layer, under]) el.remove();
  await unmount();
});

test("it is in the list, and its menus can be closed", () => {
  const read = (path: string) =>
    readFileSync(new URL(`../src/views/${path}`, import.meta.url), "utf8");
  assert.match(read("play-picker.tsx"), /<LeaveOnEscape onLeave=\{backToDetail\}/);
  for (const file of ["facet-menu-row", "source-sort-menu"])
    assert.match(read(`play-picker/${file}.tsx`), /data-menu-closer/);
});
