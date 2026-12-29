import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

// The drawn loader wants a canvas, which this page has none of.
registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});
Object.assign(globalThis, {
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IntersectionObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  CSS: { escape: (text: string) => text },
});
Object.assign(window, {
  ResizeObserver: globalThis.ResizeObserver,
  IntersectionObserver: globalThis.IntersectionObserver,
});
window.HTMLElement.prototype.scrollTo = () => {};

const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView, requestAddonsTab } = await import("../src/views/addons.tsx");

let view: ReturnType<typeof useView>;
function Page() {
  view = useView();
  return <AddonsView active />;
}
const open = (settings: object = {}) => {
  twoPeople("Pier", settings);
  return mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <Page />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
};
const tabs = () => [...document.querySelectorAll<HTMLElement>("[data-tab-id]")];
const order = () => tabs().map((tab) => tab.dataset.tabId);
const chosen = () =>
  tabs().find((tab) => tab.getAttribute("aria-selected") === "true")?.dataset.tabId;
const press = (id: string) =>
  act(async () => tabs().find((tab) => tab.dataset.tabId === id)!.click());
/** One nobody lists closes by itself, which is the way back too. */
async function lookAtAnAddon() {
  await act(async () => view.openAddonDetail("some.addon"));
  await wait();
  assert.equal(view.addonDetailId, null);
}

test("the add-ons page opens on Browse, between what is installed and the Stremio add-ons", async () => {
  const close = await open();
  await wait();
  assert.deepEqual(order().slice(0, 3), ["installed", "find", "stremio"]);
  assert.equal(chosen(), "find");
  await close();
});

test("a page that asks for the installed add-ons still gets them", async () => {
  requestAddonsTab("installed");
  const close = await open();
  await wait();
  assert.equal(chosen(), "installed");
  await close();
});

test("coming back from an add-on lands on the tab it was opened from", async () => {
  const close = await open();
  for (const id of ["stremio", "installed", "find"]) {
    await press(id);
    await lookAtAnAddon();
    assert.equal(chosen(), id);
  }
  await close();
});

test("a search on the Stremio tab survives a look at an add-on", async () => {
  const close = await open();
  await press("stremio");
  const box = document.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(box, "tor");
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await wait(400);
  await lookAtAnAddon();
  assert.equal(chosen(), "stremio");
  await close();
});
