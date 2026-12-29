// The setup shows its own colors over the app's. Closing it must not take the app's bar colors away.
import assert from "node:assert/strict";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

const { createElement } = await import("react");
const { LivingColor } = await import("../src/components/living-color.tsx");
const { colorsAsArt } = await import("../src/lib/living-color.ts");

test("colors of a page's own picture leave the bar colors of the page behind it alone", async () => {
  const { style } = document.documentElement;
  style.setProperty("--living-top-start", "red");
  const art = colorsAsArt("#204060", "#602040", "#406020", "#503010");
  const { unmount } = await renderElement(createElement(LivingColor, { art }));
  assert.ok(document.querySelector(".living-color-blend"));
  assert.equal(style.getPropertyValue("--living-top-start"), "red");
  await unmount();
  assert.equal(style.getPropertyValue("--living-top-start"), "red");
});
