// "Display Simkl Community Ratings ... on details pages" is about the title's page, not the cards.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

globalThis.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
const { useSettings } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { setSession } = await import("../src/lib/simkl/session.ts");
const { SimklPanel } = await import("../src/views/settings/simkl-panel.tsx");

test("the switch for details pages turns the rating off there and leaves the cards", async () => {
  let shown: boolean[] = [];
  function Watch() {
    const { settings } = useSettings();
    shown = [settings.showSimklDetail, settings.showSimklBadge];
    return null;
  }
  const { unmount } = await renderElement(
    createElement(
      ProfilesProvider,
      null,
      createElement(SimklProvider, null, createElement(SimklPanel), createElement(Watch)),
    ),
  );
  await act(async () => setSession({ accessToken: "made-up", username: "made-up" } as never));
  assert.deepEqual(shown, [true, true]);
  const toggle = document.querySelector<HTMLElement>(
    '[role="switch"][aria-label="Display Simkl Community Ratings"]',
  );
  const all = [...document.querySelectorAll<HTMLElement>('[role="switch"]')];
  const found = toggle ?? all.find((el) => /Community Ratings/.test(el.textContent ?? ""));
  assert.ok(found, `${all.map((el) => el.getAttribute("aria-label"))}`);
  await act(async () => found.click());
  assert.deepEqual(shown, [false, true]);
  await unmount();
});
