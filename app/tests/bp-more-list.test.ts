import assert from "node:assert/strict";
import test from "node:test";
import { bpBarPlaces, bpMoreParts } from "../src/views/big-picture/bp-bar-style.ts";
import { columnStep, type BpColumnCell, type BpDir } from "../src/views/big-picture/bp-logic.ts";
import type { BpNavKind } from "../src/views/big-picture/bp-studio-places.ts";

const ALL: BpNavKind[] = [
  "discover",
  "collections",
  "more-downloads",
  "more-books",
  "more-audiobooks",
  "more-calendar",
  "more-kids",
  "more-sites",
  "more-addons",
  "more-extensions",
  "more-together",
  "more-phone",
  "more-account",
  "settings",
];
const without = (...gone: BpNavKind[]) => ALL.filter((kind) => !gone.includes(kind));

test("More stands in short columns, with Account and Settings apart", () => {
  const { groups, foot } = bpMoreParts(without("collections", "more-downloads"));
  assert.deepEqual(groups, [
    {
      id: "browse",
      columns: [
        ["discover", "more-books", "more-audiobooks"],
        ["more-calendar", "more-kids", "more-sites"],
      ],
    },
    { id: "sources", columns: [["more-addons", "more-extensions"]] },
    { id: "connect", columns: [["more-together", "more-phone"]] },
  ]);
  assert.deepEqual(foot, ["more-account", "settings"]);
});

test("every page under More is there once, a new one and the old More page too", () => {
  const kinds = [...ALL, "more-new" as BpNavKind, "more" as BpNavKind];
  const { groups, foot } = bpMoreParts(kinds);
  assert.deepEqual([...groups.flatMap((g) => g.columns.flat()), ...foot].sort(), kinds.sort());
  assert.ok(foot.includes("more"));
  assert.ok(groups[0].columns.flat().includes("more-new" as BpNavKind));
});

test("an empty group is gone, and a few pages stay in one column", () => {
  const child: BpNavKind[] = ["discover", "more-calendar", "more-kids", "more-addons", "settings"];
  const { groups, foot } = bpMoreParts(child);
  assert.deepEqual(groups, [
    { id: "browse", columns: [["discover", "more-calendar", "more-kids"]] },
    { id: "sources", columns: [["more-addons"]] },
  ]);
  assert.deepEqual(foot, ["settings"]);
  assert.deepEqual(bpMoreParts(["settings"]).groups, []);
});

test("the owner's order holds inside a group, and the page keys walk what is seen", () => {
  const order = ["more-phone", "kids", "ebook", "more-together"];
  const { more } = bpBarPlaces(ALL, order, []);
  const { groups, foot } = bpMoreParts(more);
  const seen = groups.flatMap((g) => g.columns.flat());
  assert.ok(seen.indexOf("more-kids") < seen.indexOf("more-books"));
  assert.ok(seen.indexOf("more-phone") < seen.indexOf("more-together"));
  assert.deepEqual(more, [...seen, ...foot]);
});

const FOOT = 3;
/** Browse has three rows twice, the next column two taller ones, and Settings stands under them. */
const box = (column: number, x: number, y: number, h = 50): BpColumnCell => ({
  column: column === FOOT ? null : column,
  rect: { x, y, w: 200, h, cx: x + 100, cy: y + h / 2 },
});
const CELLS = [
  box(0, 0, 100),
  box(0, 0, 150),
  box(0, 0, 200),
  box(1, 220, 100),
  box(1, 220, 150),
  box(1, 220, 200),
  box(2, 440, 100, 75),
  box(2, 440, 175, 75),
  box(FOOT, 0, 300),
  box(FOOT, 220, 300),
];
const go = (from: number, ...dirs: BpDir[]) =>
  dirs.reduce((at, dir) => (at < 0 ? at : columnStep(at, CELLS, dir)), from);

test("up and down walk a column, and lead to and from what stands under it", () => {
  assert.equal(go(0, "down", "down"), 2);
  assert.equal(go(2, "down"), 8);
  assert.equal(go(5, "down"), 9);
  assert.equal(go(7, "down"), 9, "nothing under it, so the nearest");
  assert.equal(go(8, "up"), 2);
  assert.equal(go(9, "up"), 5);
  assert.equal(go(0, "up"), -1);
  assert.equal(go(9, "down"), -1);
});

test("left and right go to the row beside it, never up or down", () => {
  assert.equal(go(1, "right"), 4);
  assert.equal(go(2, "right", "right"), 7);
  assert.equal(go(6, "left"), 3);
  assert.equal(go(0, "left"), -1);
  assert.equal(go(7, "right"), -1);
  assert.equal(go(8, "right"), 9);
  assert.equal(go(9, "right"), -1);
});

test("in a language that runs from the right the columns are where they are seen", () => {
  const mirrored = CELLS.map(({ column, rect }) => ({
    column,
    rect: { ...rect, x: 640 - rect.x - 200, cx: 640 - rect.cx },
  }));
  assert.equal(columnStep(1, mirrored, "left"), 4);
  assert.equal(columnStep(1, mirrored, "right"), -1);
  assert.equal(columnStep(8, mirrored, "left"), 9);
});
