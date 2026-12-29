// The window buttons of Windows lie over the corner of the setup page. What stands there keeps its
// own room from the first frame, so the page is never moved down later.
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/picker-dom.tsx";

// Which system it is gets asked once, so before anything of Pier is loaded.
Object.assign(window, {
  __TAURI_INTERNALS__: {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: () => Promise.reject(new Error("no app")),
    transformCallback: () => 0,
  },
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "windows" },
});
const { click, find, openFirstRun, pause } = await import("./helpers/first-run-dom.tsx");
const { isWindowsDesktop } = await import("../src/lib/platform.ts");

const top = () => Number(/, ([\d.]+)px\)/.exec(find("[data-pier-window]")!.style.transform)![1]);

test("the Pier in its window keeps the window buttons' room free from their first frame", async () => {
  assert.equal(isWindowsDesktop(), true);
  const { unmount } = await openFirstRun();
  try {
    assert.equal(top(), 32 + 6);
    await click(find("[data-first-run-start]"));
    await pause(900);
    assert.equal(top(), 32 + 6);
  } finally {
    await unmount();
  }
});
