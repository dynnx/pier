import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Meta } from "../src/lib/cinemeta";
import { useSearchCatalog } from "../src/views/mobile/use-search-catalog";

test("a list that answers late doesn't come back over what is open now", async () => {
  const dom = new JSDOM("<div id='root'></div>");
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  let list!: ReturnType<typeof useSearchCatalog>;
  function Page() {
    list = useSearchCatalog();
    return null;
  }
  const root = createRoot(dom.window.document.getElementById("root")!);
  await act(async () => root.render(<Page />));
  const answers: ((metas: Meta[]) => void)[] = [];
  const slow = () => new Promise<Meta[]>((resolve) => answers.push(resolve));
  const film = { id: "tt1", type: "movie", name: "One" } as Meta;

  await act(async () => void list.openList("Popular", slow));
  assert.equal(list.catalog?.metas, null);
  await act(async () => list.closeCatalog());
  await act(async () => answers[0]([film]));
  assert.equal(list.catalog, null, "left with Back");

  await act(async () => void list.openList("Popular", slow));
  await act(async () => void list.openList("New", slow));
  await act(async () => answers[2]([]));
  await act(async () => answers[1]([film]));
  assert.deepEqual(list.catalog, { title: "New", metas: [], empty: undefined });

  await act(async () => void list.openList("Broken", () => Promise.reject(new Error("down"))));
  assert.deepEqual(list.catalog?.metas, []);
  await act(async () => root.unmount());
});

test("no button of the phone page does nothing", () => {
  const folder = new URL("../src/views/mobile/", import.meta.url);
  for (const name of readdirSync(folder, { recursive: true }) as string[]) {
    if (!name.endsWith(".tsx")) continue;
    const text = readFileSync(new URL(name, folder), "utf8");
    assert.doesNotMatch(text, /on(?:Press|Click)=\{\(\) => \{\}\}/, name);
  }
});
