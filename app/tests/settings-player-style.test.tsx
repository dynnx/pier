// "Player style" in Settings offers the bar that is in use, and the way back to it.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.Image ??= window.Image;
const { createElement } = await import("react");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { OnboardingProvider } = await import("../src/lib/onboarding.tsx");
const { PlayerLayoutPanel } = await import("../src/views/settings/player-layout-panel/index.tsx");

async function styles(preset: string, start: string, press: string[], ownLayouts = false) {
  const { unmount } = await renderElement(
    createElement(
      ProfilesProvider,
      null,
      createElement(OnboardingProvider, null, createElement(PlayerLayoutPanel)),
    ),
    {
      "harbor.settings": { _studioDefaultV1: true, theme: { preset, ownLayouts }, playerChromeTheme: start },
    },
  );
  const row = () =>
    [...document.querySelectorAll<HTMLElement>("button[aria-pressed], [role='radio']")].filter(
      (b) => ["Studio", "Classic", "Default", "Stremio"].includes(b.textContent ?? ""),
    );
  const chosen = () =>
    row().find((b) => (b.ariaPressed ?? b.getAttribute("aria-checked")) === "true")?.textContent;
  const seen = [chosen()];
  for (const name of press) {
    await act(async () =>
      row()
        .find((b) => b.textContent === name)!
        .click(),
    );
    seen.push(chosen());
  }
  const names = row().map((b) => b.textContent);
  await unmount();
  return { names, seen };
}

test("the Studio look's own bar is one of the choices and can be chosen again", async () => {
  const { names, seen } = await styles("studio", "auto", ["Classic", "Stremio", "Studio"]);
  assert.deepEqual(names, ["Studio", "Classic", "Stremio"]);
  assert.deepEqual(seen, ["Studio", "Classic", "Stremio", "Studio"]);
});

test("a look without a bar of its own keeps the two it had", async () => {
  const { names, seen } = await styles("cool-grey", "auto", ["Stremio", "Default"], true);
  assert.deepEqual(names, ["Default", "Stremio"]);
  assert.deepEqual(seen, ["Default", "Stremio", "Default"]);
});
