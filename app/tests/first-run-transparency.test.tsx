import assert from "node:assert/strict";
import test from "node:test";

const people = await import("./helpers/two-people.tsx");
const { act, mount, twoPeople, wait } = people;
Object.assign(window.HTMLCanvasElement.prototype, { getContext: () => ({ fillRect() {} }) });
const { YoursPage } = await import("../src/components/first-run/yours.tsx");
const { REDUCED_TRANSPARENCY, useTransparency } = await import("../src/lib/transparency.ts");
const { CLASSIC_THEME_ID, isLightColor, THEME_PRESETS } = await import("../src/lib/theme.ts");
const { parseStoredSettings } = await import("../src/lib/settings/load.ts");

/** What the computer itself asks for. */
let reduced = false;
const listening = new Set<() => void>();
window.matchMedia = ((query: string) => ({
  get matches() {
    return query === REDUCED_TRANSPARENCY && reduced;
  },
  addEventListener: (_: string, on: () => void) => listening.add(on),
  removeEventListener: (_: string, on: () => void) => listening.delete(on),
})) as never;
const reduce = (to: boolean) => act(async () => ((reduced = to), listening.forEach((on) => on())));

let shows: ReturnType<typeof useTransparency>;
function Watch() {
  shows = useTransparency();
  return null;
}
const page = (
  <>
    <YoursPage onTry={() => {}} />
    <Watch />
  </>
);
const row = () => document.querySelector<HTMLButtonElement>("[role='switch']");
const press = () => act(async () => row()!.click());

test.beforeEach(() => {
  reduced = false;
});

test("the switch starts off, changes the setting Settings has, and shows at once", async () => {
  twoPeople("Pier");
  const close = await mount(page);
  try {
    assert.equal(row()!.ariaChecked, "false");
    assert.equal(people.chosen.settings.livingColor, false, "looking at it changes nothing");
    await press();
    assert.equal(row()!.ariaChecked, "true");
    assert.equal(people.chosen.settings.livingColor, true);
    assert.equal(shows.on, true);
    await press();
    assert.equal(people.chosen.settings.livingColor, false);
    assert.equal(shows.on, false);
  } finally {
    await close();
  }
});

test("switched on in the very first start, it is still on at the next one", async () => {
  localStorage.clear();
  const close = await mount(page);
  try {
    await press();
    await wait(400);
  } finally {
    await close();
  }
  const saved = Object.values({ ...localStorage }).filter(
    (raw) => typeof raw === "string" && raw.includes('"livingColor":true'),
  );
  assert.ok(saved.length, "nothing was saved");
  for (const raw of saved) assert.equal(parseStoredSettings(raw).settings.livingColor, true);
  // The old default is still taken back once from whoever never chose it.
  assert.equal(parseStoredSettings('{"livingColor":true}').settings.livingColor, false);
});

test("a look the colors don't show in has no switch", async () => {
  twoPeople("Pier");
  const close = await mount(page);
  const look = (theme: object) =>
    act(async () => people.chosen.update((now) => ({ theme: { ...now.theme, ...theme } })));
  try {
    assert.ok(row());
    await look({ preset: CLASSIC_THEME_ID });
    assert.equal(row(), null);
    // Light looks are somebody's own colors, or a preset; never Studio itself.
    await look({ preset: "custom" });
    assert.equal(row(), null);
    assert.equal(isLightColor(THEME_PRESETS.studio.tokens["--color-canvas"]), false);
    await look({ preset: "studio", backgroundImage: "https://example.org/x.jpg" });
    assert.equal(row(), null);
    await look({ backgroundImage: null });
    assert.ok(row());
  } finally {
    await close();
  }
});

test("Reduce transparency on the computer: off with the reason, the choice kept for later", async () => {
  twoPeople("Pier");
  const close = await mount(page);
  try {
    await press();
    await reduce(true);
    assert.equal(row()!.ariaChecked, "false");
    assert.equal(row()!.disabled, true);
    assert.match(row()!.title, /Your computer has Reduce transparency on/);
    assert.equal(shows.on, false);
    assert.equal(people.chosen.settings.livingColor, true);
    await reduce(false);
    assert.equal(row()!.ariaChecked, "true");
    assert.equal(shows.on, true);
  } finally {
    await close();
  }
});
