// The Classic left menu: no surface of its own, the same buttons open and folded.
import assert from "node:assert/strict";
import test from "node:test";
import { act, app, click, find, openFirstRun } from "./helpers/first-run-dom.tsx";

const { StudioRail } = await import("../src/chrome/studio/studio-rail.tsx");
const { setTitleMenu } = await import("../src/chrome/studio/title-menu.ts");
const { DEFAULT_THEME, setCharcoal, applyTheme } = await import("../src/lib/theme.ts");

const root = document.documentElement;
const side = () => root.dataset.classicSide;
const canvas = () => root.style.getPropertyValue("--color-canvas");
const rail = () => find("[data-studio-rail]")!;
const names = () =>
  [...rail().querySelectorAll<HTMLElement>("button")]
    .filter((b) => !b.matches("[data-harbor-sidebar-toggle], [data-rail-brand]"))
    // The open menu calls Shows TV, as it always has.
    .map((b) => (b.dataset.harborNav === "shows" ? "Shows" : b.getAttribute("aria-label")));
const jumpButton = () =>
  [...rail().querySelectorAll("[data-harbor-search] ~ button, button")].some((b) =>
    (b.textContent ?? "").endsWith("K"),
  );
const tip = async (el: Element) => {
  await act(() => void el.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true })));
  await act(() => new Promise((done) => setTimeout(done, 160)));
  const text = find("[role=tooltip]")?.textContent ?? "";
  await act(() => void el.dispatchEvent(new window.MouseEvent("pointerout", { bubbles: true })));
  return text;
};
const withMenu = async (settings: object, body: () => Promise<void>) => {
  const { unmount } = await openFirstRun(settings, {}, { setup: StudioRail });
  try {
    await body();
  } finally {
    await unmount();
  }
};

test("Search is a plain row; its shortcuts are in its tip", () =>
  withMenu({}, async () => {
    assert.equal(side(), "open");
    assert.equal(jumpButton(), false, "no shortcut written in the row");
    const shown = await tip(find("[data-harbor-search]")!);
    assert.match(shown, /\//, "Search's own key");
    assert.match(shown, /K/, "the key of Jump to");
  }));

test("the floating panel keeps its shortcut button and has none of the Classic look", () =>
  withMenu({ studioMenuStyle: "floating" }, async () => {
    assert.equal(side(), undefined);
    assert.equal(jumpButton(), true);
    assert.equal(await tip(find("[data-harbor-search]")!), "");
    await act(() => app.settings.update({ studioMenuHidden: true }));
    assert.equal(side(), undefined, "folded, too");
    assert.ok(
      rail().querySelector("[data-rail-brand][data-harbor-sidebar-toggle]"),
      "its mark unfolds it",
    );
  }));

test("folded and open show the same buttons in the same order, and a button to change between them", () =>
  withMenu({}, async () => {
    const open = names();
    assert.ok(open.length > 6);
    const toggle = () => rail().querySelectorAll<HTMLButtonElement>("[data-harbor-sidebar-toggle]");
    assert.equal(toggle().length, 1);
    await click(toggle()[0]);
    assert.equal(side(), "icons");
    assert.equal(app.settings.settings.studioMenuHidden, true);
    assert.deepEqual(names(), open);
    assert.equal(toggle().length, 1);
    assert.equal(toggle()[0].getAttribute("aria-expanded"), "false");
    assert.equal(toggle()[0].querySelector(".opacity-0"), null, "seen without pointing at it");
    assert.equal(rail().querySelector("[data-harbor-search]")!.closest(".studio-rail-list"), null);
    await click(toggle()[0]);
    assert.equal(side(), "open");
  }));

test("over a title's own full page the menu keeps its surface", () =>
  withMenu({}, async () => {
    await act(() => setTitleMenu("over"));
    assert.equal(side(), "over");
    await act(() => setTitleMenu(null));
    assert.equal(side(), "open");
  }));

test("nothing is left on the page once the menu is gone", async () => {
  await withMenu({}, async () => {});
  assert.equal(side(), undefined);
});

test("the page is charcoal under the Classic menu, in Pier's own dark look only", () =>
  withMenu({}, async () => {
    const charcoal = canvas();
    assert.notEqual(charcoal, "#16171a");
    await act(() => app.settings.update({ studioMenuStyle: "floating" }));
    assert.equal(canvas(), "#16171a");
    await act(() =>
      app.settings.update({
        studioMenuStyle: "classic",
        theme: { ...DEFAULT_THEME, menuPosition: "top" },
      }),
    );
    assert.equal(canvas(), "#16171a", "the bar at the top");
    await act(() => app.settings.update({ theme: { ...DEFAULT_THEME, preset: "nord" } }));
    assert.equal(canvas(), "#2e3440");
    setCharcoal(true);
    applyTheme(DEFAULT_THEME);
    assert.equal(canvas(), charcoal);
    applyTheme(DEFAULT_THEME, { "--color-canvas": "#102030" });
    assert.equal(canvas(), "#102030", "a season's colours win");
  }));
