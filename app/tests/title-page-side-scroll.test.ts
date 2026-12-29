// The sections of a title page reach 20 px past its edges. A page that can scroll that bit to the side
// moves under the fingers, and keeps the swipe that goes back for itself (BUG 111).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the title window keeps still from side to side", () => {
  const source = readFileSync(new URL("../src/views/detail.tsx", import.meta.url), "utf8");
  const page = source.slice(source.indexOf("const detailPage = ("));
  const [studio] = page.match(/"absolute inset-0 overflow-y-auto[^"]*"/) ?? [];
  assert.match(studio ?? "", /\boverflow-x-hidden\b/);
});
