// Without a TMDB key Kids says in one line what a grown-up can do about it. It is no way into
// Settings: only a child's profile has this page (BUG 618).
import assert from "node:assert/strict";
import test from "node:test";
import { mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

globalThis.fetch = window.fetch = (async () => {
  throw new TypeError("no internet");
}) as typeof fetch;
globalThis.ResizeObserver ??= globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.Element.prototype.scrollTo = () => {};
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { TogetherProvider } = await import("../src/lib/together/provider.tsx");
const { ViewProvider } = await import("../src/lib/view.tsx");
const { Kids } = await import("../src/views/kids.tsx");
const { BpKids } = await import("../src/views/big-picture/kids/bp-kids.tsx");

const LINE = "A grown-up can add a TMDB key in Settings.";
const lines = () =>
  [...document.querySelectorAll<HTMLElement>("main p, main button")].filter((one) =>
    one.textContent?.endsWith(LINE),
  );
const begin = () =>
  mount(
    <AuthProvider>
      <SimklProvider>
        <TogetherProvider>
          <ViewProvider>
            <Kids />
          </ViewProvider>
        </TogetherProvider>
      </SimklProvider>
    </AuthProvider>,
  );

test("Kids without a TMDB key says in plain words what helps", async () => {
  twoPeople("Pier", { tmdbKey: "" });
  const close = await begin();
  try {
    await open("Sam");
    await wait(60);
    assert.deepEqual(
      lines().map((one) => one.tagName),
      ["P"],
    );
    assert.equal(lines()[0].textContent, `Nothing to show yet${LINE}`);
  } finally {
    await close();
  }
});

test("the TV's Kids page says the same, with no button to press", async () => {
  twoPeople("Pier", { tmdbKey: "" });
  const close = await mount(
    <AuthProvider>
      <SimklProvider>
        <TogetherProvider>
          <ViewProvider>
            <BpKids onSelect={() => {}} />
          </ViewProvider>
        </TogetherProvider>
      </SimklProvider>
    </AuthProvider>,
  );
  try {
    await open("Sam");
    await wait(60);
    const page = document.body.textContent!;
    assert.match(page, /Nothing to show yet/);
    assert.ok(page.includes(LINE));
    assert.doesNotMatch(page, /Try again|Try another age|Family and animated/);
  } finally {
    await close();
  }
});

test("Kids with a TMDB key says nothing about it", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await begin();
  try {
    await open("Sam");
    await wait(60);
    assert.equal(lines().length, 0);
  } finally {
    await close();
  }
});
