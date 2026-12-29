// The name of a title stands under its poster on every page of posters, not only in the rows of Home.
import assert from "node:assert/strict";
import test from "node:test";
import { act, chosen, mount, twoPeople, wait } from "./helpers/two-people.tsx";

globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
const { BpRowGrid } = await import("../src/views/big-picture/bp-row-grid.tsx");
const { BpGenreGrid } = await import("../src/views/big-picture/bp-genre-grid.tsx");
const { bpSettingsControls } = await import("../src/views/big-picture/bp-settings-catalog.ts");
const { DEFAULT } = await import("../src/lib/settings/defaults.ts");

const metas = ["Harbor Lights", "A Very Long Name That Goes On"].map((name, i) => ({
  id: `tt900${i}`,
  type: "movie",
  name,
}));
const row = { key: "r", name: "Row", type: "movie", metas } as never;
const under = () =>
  [...document.querySelectorAll("[data-bp-tile-caption]")].map((el) => el.textContent);

for (const [name, page] of [
  ["all of a row", <BpRowGrid target={{ row, title: "Row", rowKey: "r" }} onSelect={() => {}} />],
  [
    "a genre",
    <BpGenreGrid
      genre="Drama"
      metas={metas as never}
      status="ready"
      onMore={() => {}}
      onRetry={() => {}}
      onSelect={() => {}}
    />,
  ],
] as const)
  test(`${name}: names under the posters, unless they are switched off`, async () => {
    twoPeople("Pier");
    const close = await mount(page);
    try {
      await wait();
      assert.deepEqual(
        under(),
        metas.map((m) => m.name),
      );
      await act(async () => chosen.update({ hidePosterTitles: true }));
      assert.deepEqual(under(), []);
    } finally {
      await close();
    }
  });

test("the switch is in Settings on the TV, by the name the computer gives it", () => {
  const rows = bpSettingsControls("appearance", DEFAULT, (k) => k, 0, true, true);
  const own = rows.find((r) => r.id === "hidePosterTitles");
  assert.equal(own?.label, "Hide titles under posters");
  assert.equal(own?.kind === "options" && own.value, "off");
});
