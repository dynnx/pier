import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople, wait } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : next(what, context),
});
class Watch {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, {
  ResizeObserver: Watch,
  IntersectionObserver: Watch,
  CSS: { escape: (text: string) => text },
});
Object.assign(window, { ResizeObserver: Watch, IntersectionObserver: Watch });
window.HTMLElement.prototype.scrollTo = () => {};

const { ViewProvider, useView } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView } = await import("../src/views/addons.tsx");
const { COMMUNITY_LISTS } = await import("../src/lib/addons-store/community-lists.ts");
const { consumeBack } = await import("../src/lib/back-intercept.ts");

let view: ReturnType<typeof useView>;
function Page() {
  view = useView();
  return <AddonsView active />;
}
const open = () => {
  twoPeople("Pier");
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
const $ = <T extends HTMLElement = HTMLElement>(what: string) => document.querySelector<T>(what);
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const tab = (id: string) => press($(`[data-tab-id="${id}"]`));
const dialog = () => $('[role="dialog"]');
const rows = () => all("[data-addon]");
const page = async (work: () => Promise<void>) => {
  const close = await open();
  await wait();
  try {
    await work();
  } finally {
    await close();
  }
};

test("without a list only Pier's own free libraries are named, and there is a way to add more", () =>
  page(async () => {
    assert.ok(rows().length > 0);
    assert.ok(rows().every((row) => row.dataset.addon!.startsWith("free|")));
    const words = document.body.textContent!.toLowerCase();
    for (const { name } of COMMUNITY_LISTS)
      assert.ok(!words.includes(name.toLowerCase()), `${name} is named`);
    assert.match(document.body.textContent!, /Add by link/);
  }));

test("a library that is added gets its place among what the person has", () =>
  page(async () => {
    assert.equal(all("[data-mine]").length, 0);
    const row = rows()[0]!;
    await press(row.querySelector<HTMLElement>(".ab-get"));
    await wait(1200);
    assert.deepEqual(
      all("[data-mine]").map((one) => one.dataset.mine),
      [rows()[0]!.dataset.addon],
    );
    assert.notEqual(rows()[0]!.querySelector<HTMLElement>(".ab-get")!.dataset.look, "add");
  }));

test("an add-on opens in a window that closes four ways and gives the focus back", () =>
  page(async () => {
    const ways: [string, () => void][] = [
      [
        "Escape",
        () =>
          document.activeElement!.dispatchEvent(
            new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          ),
      ],
      ["the cross", () => $(".ab-window-close")!.click()],
      ["a press beside it", () => $(".ab-window-scrim")!.click()],
      ["the back button of a controller", () => assert.equal(consumeBack(), true)],
    ];
    for (const [way, act_] of ways) {
      const hit = rows()[0]!.querySelector<HTMLElement>(".ab-hit")!;
      await press(hit);
      assert.ok(dialog(), way);
      assert.ok(dialog()!.contains(document.activeElement), `${way}: the focus is inside`);
      await act(async () => act_());
      await wait();
      assert.equal(dialog(), null, way);
      assert.equal(document.activeElement, hit, `${way}: the focus is back`);
    }
  }));

test("the window lies in the page's body, over the title bar and not inside the page", () =>
  page(async () => {
    await press(rows()[0]!.querySelector<HTMLElement>(".ab-hit"));
    assert.equal(dialog()!.parentElement, document.body);
    for (const part of [$(".ab-window-scrim")!, dialog()!])
      assert.ok(Number(part.className.match(/z-\[(\d+)\]/)![1]) > 140);
  }));

test("a library in use stands under Books on Installed, once", () =>
  page(async () => {
    // The check mark of the one added before is still there for a moment.
    await wait(1200);
    const row = rows()[0]!;
    if (row.querySelector<HTMLElement>(".ab-get")!.dataset.look === "add") {
      await press(row.querySelector<HTMLElement>(".ab-get"));
      await wait(1200);
    }
    const key = row.dataset.addon!;
    await tab("installed");
    assert.equal(all(`[data-installed="${key}"]`).length, 1);
    assert.match($(`[data-installed="${key}"]`)!.closest("section")!.textContent!, /^Books1/);
    await press($(`[data-installed="${key}"] .ab-hit`));
    assert.ok(dialog());
  }));

test("leaving the tab takes the window along", () =>
  page(async () => {
    await press(rows()[0]!.querySelector<HTMLElement>(".ab-hit"));
    await tab("stremio");
    assert.equal(dialog(), null);
    await tab("find");
    assert.equal(dialog(), null);
  }));

test("the banner names only what Pier comes with, turns by its arrows, and starts over", () =>
  page(async () => {
    const slides = all("[data-slide]");
    assert.equal(slides.length, 6);
    const on = () => $("[data-slide][data-on]")!.dataset.slide;
    const [back, next] = all(".ab-banner-foot .ab-arrow");
    assert.equal(on(), "books");
    await press(back);
    assert.equal(on(), "subtitles");
    await press(next);
    assert.equal(on(), "books");
    // The line filling up is what turns it, and it does not fill while somebody is at it.
    const full = () =>
      act(async () => {
        // This page has no animations, so React listens for the older name of the event.
        for (const name of ["animationend", "webkitAnimationEnd"])
          $(".ab-banner-line b")?.dispatchEvent(new window.Event(name, { bubbles: true }));
      });
    await act(async () => (document.activeElement as HTMLElement).blur());
    await full();
    assert.equal(on(), "manga");
    assert.ok(slides.filter((slide) => !slide.hasAttribute("inert")).length === 1);
  }));

test("a kind without an add-on leads to adding a link", () =>
  page(async () => {
    const slide = $('[data-slide="manga"]')!;
    assert.equal(slide.querySelector("button")!.textContent, "Add by link");
  }));

test("the Stremio tab does not show what is installed a second time", () =>
  page(async () => {
    await tab("stremio");
    const inside = all("button, [role=tab]").filter(
      (one) => one.textContent!.trim() === "Installed" && !one.dataset.tabId,
    );
    assert.equal(inside.length, 0);
  }));

test("the way back out of a Stremio add-on closes its window once, also over a kind", () =>
  page(async () => {
    await press($('[data-slide="books"] .ab-slide-more'));
    const books = () => $('[data-kind="books"]')!.getAttribute("aria-selected");
    assert.equal(books(), "true", "the kind is open");
    await act(async () => view.openAddonDetail("some.addon"));
    await wait();
    // Nobody lists this one, so it closes by itself. The kind under it stays.
    assert.equal(view.addonDetailId, null);
    assert.equal(dialog(), null);
    assert.equal(books(), "true", "the kind is still open");
  }));
