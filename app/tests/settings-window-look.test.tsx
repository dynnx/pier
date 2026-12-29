// "Top-right controls" and "Frost the top bar on scroll" say and do the same thing in the Studio look.
import assert from "node:assert/strict";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

Object.defineProperty(window.navigator, "userAgent", {
  value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  configurable: true,
});
Object.assign(window, {
  __TAURI_INTERNALS__: {
    invoke: async () => null,
    transformCallback: () => 0,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  },
});

const paper = new Proxy({}, { get: () => () => paper, set: () => true });
window.HTMLCanvasElement.prototype.getContext = (() => paper) as never;

const { createElement } = await import("react");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { DEFAULT_THEME } = await import("../src/lib/theme.ts");
const { StudioWindowButtons } = await import("../src/chrome/studio/window-buttons.tsx");
const { WindowTab } = await import("../src/views/settings/theme-panel.tsx");

async function shown<T>(piece: unknown, settings: Record<string, unknown>, read: () => T) {
  const { unmount } = await renderElement(
    createElement(ProfilesProvider, null, createElement(piece as never)),
    { "harbor.settings": { useNativeTitleBar: false, hybridTitleBar: false, ...settings } },
  );
  try {
    return read();
  } finally {
    await unmount();
  }
}

test("the Studio look's window buttons have no box when they are clean", async () => {
  const boxless = () =>
    document
      .querySelector('[data-window-button="close"]')!
      .closest("[data-cleannav]")
      ?.getAttribute("data-cleannav") === "on";
  assert.equal(
    await shown(StudioWindowButtons, { topbarAppearance: "transparent" }, boxless),
    true,
  );
  assert.equal(await shown(StudioWindowButtons, { topbarAppearance: "filled" }, boxless), false);
});

test("frosting the top bar can't be switched in the look that has its own bar", async () => {
  const locked = () =>
    document.querySelectorAll('[aria-disabled="true"], button:disabled, [inert]').length;
  const look = (preset: string, ownLayouts = false) => ({
    topbarAppearance: "filled",
    _studioDefaultV1: true,
    theme: { ...DEFAULT_THEME, preset, ownLayouts },
  });
  const count = async (preset: string, own?: boolean) => shown(WindowTab, look(preset, own), locked);
  assert.equal(await count("studio"), (await count("cool-grey", true)) + 1);
  assert.equal(await count("studio"), await count("cool-grey"), "a theme only changes the colours");
});
