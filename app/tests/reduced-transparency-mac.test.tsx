import assert from "node:assert/strict";
import test from "node:test";

const { act, chosen, mount, twoPeople, wait } = await import("./helpers/two-people.tsx").then(
  (all) => ({ ...all, chosen: () => all.chosen }),
);
const { useTransparency } = await import("../src/lib/transparency.ts");

let shows: ReturnType<typeof useTransparency>;
function Watch() {
  shows = useTransparency();
  return null;
}

test("on a Mac the app asks the system, and again when somebody comes back to it", async () => {
  twoPeople("Pier");
  let system = true;
  const page = window as unknown as Record<string, unknown>;
  page.__TAURI_OS_PLUGIN_INTERNALS__ = { platform: "macos" };
  page.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => 0,
    invoke: async (command: string) => {
      if (command === "reduced_transparency") return system;
      throw new Error("not here");
    },
  };
  window.matchMedia = (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
  const close = await mount(<Watch />);
  try {
    await act(async () => chosen().update({ livingColor: true }));
    await wait();
    assert.deepEqual(shows, { possible: true, reduced: true, on: false });
    system = false;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await wait();
    assert.deepEqual(shows, { possible: true, reduced: false, on: true });
  } finally {
    await close();
    delete page.__TAURI_INTERNALS__;
    delete page.__TAURI_OS_PLUGIN_INTERNALS__;
  }
});
