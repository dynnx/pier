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
(window as any).__TAURI_INTERNALS__ = {
  invoke: async () => null,
  transformCallback: () => 1,
  unregisterCallback() {},
  metadata: {
    currentWindow: { label: "main" },
    currentWebview: { label: "main", windowLabel: "main" },
  },
};

const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView } = await import("../src/views/addons.tsx");
const { consumeBack } = await import("../src/lib/back-intercept.ts");
const { streamKind } = await import("../src/lib/plugins/kinds/stream.ts");

const LIST = "https://a.test/l";
const entry = (id: string, types: string[], more = {}) => ({
  id,
  name: `Name ${id}`,
  version: "1",
  lang: ["en"],
  nsfw: false,
  format: "nuvio",
  types,
  installed: false,
  installedId: null,
  installedVersion: null,
  updateAvailable: false,
  repoDisabled: false,
  ...more,
});
const repo = (entries: object[], more = {}) => ({
  kind: "stream",
  url: LIST,
  name: "A list",
  host: "a.test",
  format: "nuvio",
  entries,
  installedCount: 0,
  updates: 0,
  checkedAt: 1,
  error: null,
  loading: false,
  foreign: null,
  ...more,
});
const many = (count: number, id: string, types: string[]) =>
  Array.from({ length: count }, (_, n) => entry(`${id}${n}`, types));

const $ = <T extends HTMLElement = HTMLElement>(what: string) => document.querySelector<T>(what);
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)];
const press = (el: HTMLElement | null | undefined) =>
  act(async () => {
    assert.ok(el, "nothing to press");
    el.focus();
    el.click();
  });
const kinds = () => all("[data-kind]").map((one) => one.dataset.kind);
const chosen = () => $('[data-kind][aria-selected="true"]')!.dataset.kind;
const names = () => all("[data-addon]").map((one) => one.dataset.addon!.split("|").at(-1)!);
const slide = () => $("[data-slide][data-on]")!.dataset.slide;
const type = (text: string) =>
  act(async () => {
    const box = $<HTMLInputElement>(".ab-head input")!;
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new window.Event("input", { bubbles: true }));
  });

let entries: object[] = [];
const listening = new Set<() => void>();
const told = () => listening.forEach((fn) => fn());
async function page(what: object[], work: () => Promise<void>, settings: object = {}, more = {}) {
  entries = what;
  const real = { ...streamKind };
  Object.assign(streamKind, {
    load: async () => {},
    plugins: () => [],
    subscribe: (fn: () => void) => (listening.add(fn), () => void listening.delete(fn)),
    repos: () => (entries.length ? [repo(entries, more)] : []),
  });
  twoPeople("Pier", settings);
  const close = await mount(
    <AuthProvider>
      <TogetherProvider>
        <ViewProvider>
          <AddonsView active />
        </ViewProvider>
      </TogetherProvider>
    </AuthProvider>,
  );
  await wait();
  try {
    await work();
  } finally {
    await close();
    Object.assign(streamKind, real);
  }
}

const MIXED = [...many(6, "film", ["movie"]), ...many(2, "anime", ["anime"]), entry("tv", ["live"])];

test("without a list there is All, and the one kind Pier itself comes with", () =>
  page([], async () => {
    assert.deepEqual(kinds(), ["all", "books"]);
    assert.equal(chosen(), "all");
    assert.equal(all("[data-section]").length, 0);
  }));

test("All shows a short section for every kind there is, and none for the others", () =>
  page(MIXED, async () => {
    assert.deepEqual(kinds(), ["all", "books", "anime", "video", "live"]);
    assert.equal(chosen(), "all");
    assert.deepEqual(
      all("[data-section]")
        .map((one) => one.dataset.section)
        .sort(),
      ["anime", "live", "video"],
    );
  }));

test("See all leads to the tab of its kind, with all of it, and back again", () =>
  page(MIXED, async () => {
    for (const kind of ["anime", "live", "video"]) {
      const go = $(`[data-section="${kind}"] .ab-section-head .ab-quiet`);
      await press(go);
      assert.equal(chosen(), kind);
      const inside = names();
      assert.ok(inside.length && inside.every((name) => name.startsWith(kind.slice(0, 1) === "v" ? "film" : kind === "live" ? "tv" : "anime")), `${kind}: ${inside}`);
      assert.ok($('[data-tab-id="find"]'), "the tabs of the page stay");
      assert.ok($(".ab-feature"), "the banner stays");
      assert.equal(slide(), kind);
      await act(async () => assert.equal(consumeBack(), true));
      assert.equal(chosen(), "all");
      assert.equal(
        document.activeElement,
        $(`[data-section="${kind}"] .ab-section-head .ab-quiet`),
        "the focus is back where it was",
      );
    }
    assert.equal(consumeBack(), false);
  }));

test("a tab keeps the focus, and All is one press away", () =>
  page(MIXED, async () => {
    await press($('[data-kind="video"]'));
    assert.equal(document.activeElement, $('[data-kind="video"]'));
    assert.equal(names().length, 6);
    await press($('[data-kind="all"]'));
    assert.equal(document.activeElement, $('[data-kind="all"]'));
    assert.equal(all("[data-section]").length, 3);
  }));

test("a search looks through every kind, whichever one is open", () =>
  page(MIXED, async () => {
    await press($('[data-kind="live"]'));
    await type("name");
    await wait(50);
    assert.deepEqual(new Set(names().map((name) => name.replace(/\d+$/, ""))), new Set(["film", "anime", "tv"]));
    assert.equal(all(".ab-found h2").length, 3);
    await type("name anime1");
    await wait(50);
    assert.deepEqual(names(), ["anime1"]);
    await type("");
    await wait(50);
    assert.equal(chosen(), "live");
  }));

test("a kind that goes away with its list leaves All behind", () =>
  page(MIXED, async () => {
    await press($('[data-kind="live"]'));
    entries = MIXED.slice(0, 6);
    await act(async () => told());
    await wait(50);
    assert.deepEqual(kinds(), ["all", "books", "video"]);
    assert.equal(chosen(), "all");
    assert.equal(all("[data-section]").length, 1);
    assert.equal(consumeBack(), false);
  }));

test("a kind with only add-ons for adults is not there until they are shown", async () => {
  const what = [...many(2, "film", ["movie"]), entry("tv", ["live"], { nsfw: true })];
  await page(what, async () => assert.deepEqual(kinds(), ["all", "books", "video"]));
});

test("under All the banner goes through every kind, and with a kind open it is that one's", () =>
  page(MIXED, async () => {
    const [back, next] = all(".ab-banner-foot > .ab-arrow");
    const seen = new Set<string>();
    for (let n = 0; n < 6; n += 1) {
      seen.add(slide()!);
      await press(next);
    }
    assert.equal(seen.size, 6);
    await press($('[data-kind="anime"]'));
    const full = () =>
      act(async () => {
        for (const name of ["animationend", "webkitAnimationEnd"])
          $(".ab-banner-line b")?.dispatchEvent(new window.Event(name, { bubbles: true }));
      });
    await act(async () => (document.activeElement as HTMLElement).blur());
    await full();
    assert.equal(slide(), "anime", "it does not turn by itself any more");
    await press(next);
    assert.equal(chosen(), "video");
    assert.equal(slide(), "video");
    await press(back);
    assert.equal(chosen(), "anime");
  }));

test("a list with hundreds draws a page of them, in All and in its tab", () =>
  page(many(900, "film", ["movie"]), async () => {
    assert.ok(names().length < 80, `All: ${names().length}`);
    await press($('[data-kind="video"]'));
    assert.ok(names().length <= 60, `Movies: ${names().length}`);
    assert.match($(".ab-kind .ab-count")!.textContent!, /900/);
  }));

test("a list that does not answer still shows what it had, in its kind too", () =>
  page(
    MIXED,
    async () => {
      assert.equal(all("[data-section]").length, 3);
      await press($('[data-kind="video"]'));
      assert.equal(names().length, 6);
      assert.ok(all(".ab-note").length === 1);
    },
    {},
    { error: "no-answer" },
  ));
