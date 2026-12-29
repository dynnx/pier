// A child's Kids page is their Home, but what they began was not found on it (BUG 637).
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount, open, twoPeople, wait } from "./helpers/two-people.tsx";

const RATED: Record<number, string> = { 1: "G", 2: "PG", 3: "PG-13", 4: "" };
globalThis.fetch = window.fetch = (async (input: unknown) => {
  const id = Number(/movie\/(\d+)$/.exec(new URL(String(input)).pathname)?.[1]);
  if (!(id in RATED)) return Response.json({}, { status: 404 });
  const release_dates = [{ certification: RATED[id] }];
  return Response.json({
    id,
    title: `Film ${id}`,
    genres: [{ id: 16, name: "Animation" }],
    release_dates: { results: [{ iso_3166_1: "US", release_dates }] },
  });
}) as typeof fetch;
globalThis.self ??= window;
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
const { listLocalCwMerged, saveLocalCw } = await import("../src/lib/local-cw.ts");
const { useKidsContinue } = await import("../src/views/kids/use-kids-continue.ts");
const { KidsContinue } = await import("../src/views/kids/kids-continue.tsx");
const { Kids } = await import("../src/views/kids.tsx");

let begun: string;
function Look() {
  begun = useKidsContinue()
    .map((item) => item._id.slice(-1))
    .sort()
    .join();
  return <KidsContinue />;
}
const show = (page: React.ReactNode) =>
  mount(
    <AuthProvider>
      <SimklProvider>
        <TogetherProvider>
          <ViewProvider>{page}</ViewProvider>
        </TogetherProvider>
      </SimklProvider>
    </AuthProvider>,
  );
const rows = () => document.body.textContent!.split("Continue Watching").length - 1;
const start = (id: number) =>
  act(async () =>
    saveLocalCw({
      id: `tmdb:movie:${id}`,
      type: "movie",
      name: `Film ${id}`,
      positionMs: 600_000,
      durationMs: 6_000_000,
      t: Date.now() - id * 1000,
    } as never),
  );

test("a child finds what they began, without what is too old, and all of it stays kept", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  const close = await show(<Look />);
  try {
    await open("Sam");
    await wait(60);
    assert.equal(rows(), 0, "nothing begun, so no row");
    await start(3);
    await wait(80);
    assert.equal(rows(), 0, "only one that is too old, so no row either");
    for (const id of [1, 2, 4]) await start(id);
    await wait(120);
    assert.equal(begun, "1,2,4");
    assert.equal(rows(), 1);
    assert.equal(listLocalCwMerged().length, 4);
  } finally {
    await close();
  }
});

test("Kids has the row in a child's profile only", async () => {
  twoPeople("Pier", { tmdbKey: "key" });
  await start(1);
  const close = await show(<Kids />);
  try {
    await wait(120);
    assert.equal(rows(), 0, "a grown-up has it on Home");
    await open("Sam");
    await start(1);
    await wait(120);
    assert.equal(rows(), 1);
  } finally {
    await close();
  }
});
