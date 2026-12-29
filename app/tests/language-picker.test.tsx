// The language search as somebody uses it: open, type, choose.
import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { act, renderElement } from "./helpers/picker-dom";

Object.assign(globalThis, {
  HTMLInputElement: (window as never as typeof globalThis).HTMLInputElement,
});
const { LanguagePicker } = await import("../src/components/language-picker/language-picker");
const items = () => [
  ...document.querySelectorAll<HTMLElement>("[data-language-search] [role^=menuitem]"),
];
const field = () => document.querySelector<HTMLInputElement>("[data-language-search] input")!;
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });

test("own languages stand first, then what was found; a name finds any other", async () => {
  const chosen: (string | null)[] = [];
  const page = await renderElement(
    <LanguagePicker
      value={null}
      own={["German"]}
      found={
        new Map([
          ["French", 1],
          ["Hindi", 4],
        ])
      }
      onChange={(l) => chosen.push(l)}
    />,
  );
  await act(() => document.querySelector<HTMLElement>("[data-language-picker]")!.click());
  const said = items().map((i) => i.textContent ?? "");
  assert.equal(said.length, 4);
  for (const [i, name] of ["Any language", "German", "Hindi", "French"].entries())
    assert.ok(said[i].startsWith(name), said[i]);
  assert.match(said[1], /Not found here/);
  await type("suomi");
  assert.equal(items().length, 1);
  await type("zzzz");
  assert.equal(items().length, 0);
  await type("hin");
  await act(() => items()[0].click());
  assert.deepEqual(chosen, ["Hindi"]);
  await page.unmount();
});
