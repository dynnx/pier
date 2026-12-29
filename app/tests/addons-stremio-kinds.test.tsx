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

const addon = (id: string, category: string, more = {}) => ({
  uuid: id,
  slug: id,
  url: `https://x.test/${id}`,
  manifestUrl: `https://x.test/${id}/manifest.json`,
  manifest: { id, name: `Name ${id}`, description: "d", behaviorHints: {}, ...more },
  stars: 5,
  categories: [{ name: category, slug: category }],
  configureUrl: null,
  createdAt: "",
  updatedAt: "",
});
const ADDONS = [
  ...Array.from({ length: 6 }, (_, n) => addon(`sub${n}`, "subtitles")),
  addon("meta", "metadata"),
  addon("adult", "anime", { behaviorHints: { adult: true } }),
];
const asked: string[] = [];
globalThis.fetch = window.fetch = (async (what: string | URL | Request) => {
  const url = new URL(String(what instanceof Request ? what.url : what), "https://x.test");
  if (url.host !== "stremio-addons.net") return Response.json({}, { status: 404 });
  asked.push(url.pathname + url.search);
  if (url.pathname.endsWith("/categories"))
    return Response.json({
      categories: ["http+streams", "metadata", "subtitles", "anime", "torrents"].map((slug) => ({
        name: slug,
        slug,
      })),
    });
  if (url.pathname.endsWith("/rising")) return Response.json({ addons: [] });
  const category = url.searchParams.get("category");
  const addons = ADDONS.filter((one) => !category || one.categories[0]!.slug === category);
  return Response.json({
    addons,
    pagination: { page: 1, limit: 100, total: addons.length, totalPages: 1, hasNextPage: false },
  });
}) as typeof fetch;

const { ViewProvider } = await import("../src/lib/view.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { AddonsView } = await import("../src/views/addons.tsx");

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

test("Stremio starts with All too: short lists, and a tab for each kind the site has", async () => {
  twoPeople("Pier");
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
  await press($('[data-tab-id="stremio"]'));
  await wait(200);
  assert.equal(chosen(), "all");
  assert.deepEqual(kinds(), ["all", "http+streams", "metadata", "subtitles", "anime", "torrents"]);
  assert.deepEqual(
    all("[data-section]").map((one) => one.dataset.section),
    ["metadata", "subtitles"],
    "a kind without an add-on has no list, and neither has one with only add-ons for adults",
  );
  assert.equal(all('[data-section="subtitles"] [data-addon]').length, 4);
  assert.equal(asked.filter((one) => one.includes("limit=200")).length, 1, "one look for all lists");
  assert.ok(!asked.some((one) => one.includes("category=")), "and none for each kind");

  await press($('[data-section="subtitles"] .ab-section-head .ab-quiet'));
  await wait(100);
  assert.equal(chosen(), "subtitles");
  assert.ok(document.activeElement?.closest(".ab-kind"), "the focus is on what opened");
  assert.equal(all("[data-stremio-kind] .ab-card:not(.ab-ghost)").length, 6);
  await press($('[data-kind="all"]'));
  assert.equal(all("[data-section]").length, 2);
  await close();
});
