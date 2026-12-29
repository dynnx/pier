import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { act, mount, twoPeople } from "./helpers/two-people.tsx";

registerHooks({
  resolve: (what, context, next) =>
    what.startsWith("lottie-web")
      ? { url: "data:text/javascript,export default {}", shortCircuit: true }
      : /\.(webp|svg|png)$/.test(what)
        ? { url: `data:text/javascript,export default ${JSON.stringify(what)}`, shortCircuit: true }
        : next(what, context),
});
type Seen = (entries: { target: Element; isIntersecting: boolean }[]) => void;
const watched = new Map<Element, Seen>();
class Watch {
  seen: Seen;
  constructor(seen: Seen) {
    this.seen = seen;
  }
  observe(el: Element) {
    watched.set(el, this.seen);
  }
  unobserve(el: Element) {
    watched.delete(el);
  }
  disconnect() {}
}
Object.assign(globalThis, { IntersectionObserver: Watch });
Object.assign(window, { IntersectionObserver: Watch });
const comeNear = () =>
  act(async () => {
    for (const [target, seen] of [...watched]) seen([{ target, isIntersecting: true }]);
  });

const { Card } = await import("../src/views/addons/browse/card.tsx");
const { LogoWall } = await import("../src/views/addons/browse/tile-picture.tsx");
const { slidesOf } = await import("../src/views/addons/browse/slides.ts");

const show = async (node: React.ReactNode, work: () => Promise<void>) => {
  twoPeople("Pier");
  watched.clear();
  const close = await mount(node);
  try {
    await work();
  } finally {
    await close();
  }
};
const tile = (more: Partial<Parameters<typeof Card>[0]>) => (
  <Card name="Harbour" action={null} onOpen={() => {}} {...more} />
);
const art = () => document.querySelector<HTMLElement>(".ab-card-art")!;
const images = () => [...art().querySelectorAll("img")].map((img) => img.getAttribute("src"));
const fails = (src: string) =>
  act(async () => {
    const img = [...art().querySelectorAll("img")].find((one) => one.getAttribute("src") === src);
    assert.ok(img, `no picture ${src}`);
    img.dispatchEvent(new window.Event("error"));
  });

test("nothing is asked for before a tile comes near", () =>
  show(tile({ name: "Twitch", logo: "https://a.test/i.png" }), async () => {
    assert.deepEqual(images(), []);
    await comeNear();
    assert.equal(images().length, 1);
  }));

test("a picture that shows the logo itself has no second one on it", () =>
  show(tile({ name: "Twitch" }), async () => {
    await comeNear();
    assert.equal(images().length, 1);
    assert.equal(art().querySelector(".ab-icon"), null);
  }));

test("an add-on's own wide picture gets its logo in the corner", () =>
  show(tile({ background: "https://a.test/wide.jpg", logo: "https://a.test/i.png" }), async () => {
    await comeNear();
    assert.deepEqual(images(), ["https://a.test/wide.jpg", "https://a.test/i.png"]);
    assert.ok(art().querySelector("[data-corner] .ab-icon"));
  }));

test("what doesn't come is replaced: the logo, then Pier's own mark", () =>
  show(tile({ background: "https://a.test/wide.jpg", logo: "https://a.test/i.png" }), async () => {
    await comeNear();
    await fails("https://a.test/wide.jpg");
    assert.deepEqual(images(), ["https://a.test/i.png"]);
    assert.equal(art().querySelector("[data-corner]"), null);
    await fails("https://a.test/i.png");
    assert.deepEqual(images(), []);
    assert.ok(art().querySelector(".ab-icon svg"));
  }));

test("one without any picture has its mark at once, on the mark's colour", () =>
  show(tile({}), async () => {
    assert.ok(art().querySelector(".ab-icon svg"));
    assert.ok(art().style.background);
  }));

test("a wall of logos leaves out the ones that don't come", () =>
  show(
    <LogoWall
      most={2}
      logos={["a", "b", "c"].map((id) => ({ name: id, logo: `https://a.test/${id}.png` }))}
    />,
    async () => {
      const shown = () => [...document.querySelectorAll("img")].map((img) => img.src);
      assert.deepEqual(shown(), ["https://a.test/a.png", "https://a.test/b.png"]);
      await act(async () =>
        document.querySelector("img")!.dispatchEvent(new window.Event("error")),
      );
      assert.deepEqual(shown(), ["https://a.test/b.png", "https://a.test/c.png"]);
    },
  ));

test("the banner shows a service only when the person's own lists have it, and names it", () => {
  const t = (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key) => String(vars?.[key]));
  const thing = (name: string, cover: string, from = "list") =>
    ({ key: name, item: { key: name, name, from, covers: [cover] } }) as never;
  const live = (things: never[]) => slidesOf(t as never, things).find((one) => one.id === "live")!;
  assert.equal(live([]).brand, undefined);
  assert.equal(live([thing("Harbour TV", "live")]).brand, undefined);
  const twitch = live([thing("Harbour TV", "live"), thing("Twitch", "live")]);
  assert.match(twitch.brand!.banner.src, /^https:/);
  assert.match(twitch.text, /Twitch/);
  assert.equal(twitch.go.to, "add-on");
  assert.equal(live([thing("Twitch", "manga")]).brand, undefined, "only under its own kind");
});
