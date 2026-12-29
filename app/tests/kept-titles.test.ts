import assert from "node:assert/strict";
import test from "node:test";
import type { Frame } from "../src/lib/view.tsx";
import { packTabs, readTabs, showTitlesOf } from "../src/views/detail/studio/kept-titles.ts";
import {
  clearTitleTabs,
  closeTitleTab,
  KEPT_TITLES,
  openTitleTab,
  setTitleTabsMinimized,
  showTitleTab,
  titleTabsState,
} from "../src/views/detail/studio/title-panel-store.ts";

const saved = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  },
});

const home = { kind: "home" } as Frame;
const meta = (id: string) => ({ id, type: "movie", name: id }) as never;
const frame = (id: string) => ({ kind: "meta", meta: meta(id) }) as Frame;
const playing = (id: string) =>
  ({ kind: "player", src: { url: "x", meta: meta(id), pageDocked: true } }) as never as Frame;
const show = (...ids: string[]) => ids.forEach((id) => showTitleTab({ id, meta: meta(id) }));
const tabs = () => titleTabsState().tabs.map((t) => t.id);
const nav = (stack: Frame[]) => {
  const at = { stack, set: (f: (s: Frame[]) => Frame[]) => void (at.stack = f(at.stack)) };
  return at;
};
const shown = (stack: Frame[]) =>
  stack.map((f) => (f.kind === "meta" ? f.meta.id : f.kind)).join(">");

test("one too many takes away the title that was not looked at for longest", () => {
  clearTitleTabs();
  show("a", "b", "c", "d", "e");
  assert.equal(tabs().length, KEPT_TITLES);
  show("a"); // looked at again
  show("f");
  assert.deepEqual(tabs().sort(), ["a", "c", "d", "e", "f"]);
});

test("the X of the title on screen leaves its page, and does not bring up one that was only kept", () => {
  clearTitleTabs();
  show("kept", "open");
  const at = nav([home, frame("open")]);
  closeTitleTab("open", at.set);
  assert.deepEqual(tabs(), ["kept"]);
  assert.equal(shown(at.stack), "home");
});

test("the X of a title whose video plays ends the video too", () => {
  clearTitleTabs();
  show("open");
  const at = nav([home, frame("open"), playing("open")]);
  closeTitleTab("open", at.set);
  assert.equal(shown(at.stack), "home");
});

test("pressing the title whose video plays changes nothing", () => {
  clearTitleTabs();
  show("open");
  const at = nav([home, frame("open"), playing("open")]);
  const before = at.stack;
  openTitleTab("open", at.set);
  assert.equal(at.stack, before);
});

test("another kept title comes in the place of what plays", () => {
  clearTitleTabs();
  show("kept", "open");
  const at = nav([home, frame("open"), playing("open")]);
  openTitleTab("kept", at.set);
  assert.equal(shown(at.stack), "home>open>kept");
});

test("each person has their own titles, and they are back after a restart", () => {
  clearTitleTabs();
  showTitlesOf("grown-up");
  show("a", "b");
  setTitleTabsMinimized(true);
  showTitlesOf("child");
  assert.deepEqual(tabs(), []);
  show("cartoon");
  showTitlesOf("grown-up");
  assert.deepEqual(tabs(), ["a", "b"]);
  assert.equal(titleTabsState().activeId, null);
  assert.deepEqual(readTabs(saved.get("harbor.studio.titles.child")!).map((t) => t.id), ["cartoon"]);
});

test("a live channel and broken notes are not kept", () => {
  assert.deepEqual(packTabs([{ id: "tv", meta: meta("tv"), liveContext: true }]), []);
  assert.deepEqual(readTabs("{"), []);
  assert.deepEqual(readTabs('[{"id":"a"},null]'), []);
});
