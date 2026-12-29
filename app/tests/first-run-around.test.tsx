// Setup inside the app: its arrow keys, the locks and the profile picker over it, and the other setup.
import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { act, app, chapter, click, find, openFirstRun, pause, press, saved } from "./helpers/first-run-dom.tsx";


// A plain Node cannot load this one the way the app does.
registerHooks({
  resolve: (name, context, next) =>
    name === "gifenc"
      ? {
          url: "data:text/javascript,export const GIFEncoder=0,quantize=0,applyPalette=0",
          shortCircuit: true,
        }
      : next(name, context),
  load: (url, context, next) => {
    const file = next(url, context);
    if (!url.endsWith("/set-icon.tsx")) return file;
    return {
      ...file,
      source: String(file.source).replaceAll("import.meta.glob", "((..._) => ({}))"),
    };
  },
});

const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
window.Element.prototype.scrollIntoView ??= () => {};
const { OnboardingModal } = await import("../src/components/onboarding.tsx");
const { AppLock } = await import("../src/components/app-lock.tsx");
const { ProfilePickerModal } = await import("../src/components/profile-picker/picker-modal.tsx");

const at = (n: number, more: object = {}) => ({
  "harbor.onboarding": {
    onboarded: false,
    nudges: {},
    setup: {
      flow: 2,
      at: n,
      seen: n,
      film: "ja",
      picked: false,
      learning: false,
      answered: true,
      before: SUBLING_TV_DEFAULTS,
      without: true,
      picks: [],
      voted: [],
      extras: {},
      ...more,
    },
  },
});
type Around = Parameters<typeof openFirstRun>[2];
const run = async (
  settings: object | undefined,
  stored: Record<string, object>,
  around: Around,
  body: () => Promise<void>,
) => {
  const { unmount } = await openFirstRun(settings, stored, around);
  try {
    await body();
  } finally {
    await unmount();
  }
};
const flags = () => JSON.parse(localStorage.getItem("harbor.onboarding")!);
const theme = (preset: string) => act(() => app.settings.update((s) => ({ theme: { ...s.theme, preset: preset as never } })));

const classicSetup = () => !!find("[role='dialog']") && !find("[data-first-run]");
test("Pier classic chosen for the colors: the new setup goes on, also after Pier was closed", async () => {
  let left: Record<string, object> = {};
  await run({}, at(4), { setup: OnboardingModal }, async () => {
    await click(find("[data-look='cool-grey']"));
    await pause(100);
    assert.equal(saved().theme.preset, "cool-grey");
    assert.equal(chapter(), "yours");
    left = {
      "harbor.onboarding": flags(),
      "harbor.profiles.v1": JSON.parse(localStorage.getItem("harbor.profiles.v1")!),
    };
  });
  await run({ _studioDefaultV1: true, theme: { preset: "cool-grey" } }, left, { setup: OnboardingModal }, async () => {
    assert.equal(chapter(), "yours");
    await click(find("[data-first-run-next]"));
    await click(find("[data-first-run-next]"));
    await pause(700);
    assert.equal(flags().onboarded, true);
    assert.ok(!find("[role='dialog']"), "no second setup after it");
  });
});
test("a theme that arrives on the opening page does not change the setup either", () =>
  run({}, {}, { setup: OnboardingModal }, async () => {
    assert.equal(chapter(), "welcome");
    await theme("cool-grey");
    assert.equal(chapter(), "welcome");
  }));
test("an old setup that was not finished stays the old one", () =>
  run(
    { _studioDefaultV1: true, theme: { preset: "cool-grey" } },
    { "harbor.onboarding": { onboarded: false, nudges: {} } },
    { setup: OnboardingModal },
    async () => {
      assert.ok(classicSetup());
      await theme("nord");
      assert.ok(classicSetup(), "also with another theme");
    },
  ));

/** The page has no layout here: the languages stand in their two columns, everything else is nowhere. */
async function laidOut(body: () => Promise<void>) {
  const proto = window.Element.prototype;
  const { getBoundingClientRect: rect, getClientRects: rects } = proto;
  proto.getBoundingClientRect = function (this: Element) {
    if (this.matches("[data-first-run]")) return new window.DOMRect(0, 0, 1000, 760) as DOMRect;
    const all = [...document.querySelectorAll("[data-code]")];
    const i = all.indexOf(this);
    if (i < 0) return new window.DOMRect(0, 0, 0, 0) as DOMRect;
    const rows = Math.ceil(all.length / 2);
    return new window.DOMRect(Math.floor(i / rows) * 200, 200 + (i % rows) * 36, 190, 36) as DOMRect;
  };
  proto.getClientRects = (() => [1]) as never;
  try {
    await body();
  } finally {
    Object.assign(proto, { getBoundingClientRect: rect, getClientRects: rects });
  }
}
window.DOMRect ??= class {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
} as never;

test("with the app's own arrow keys: Enter chooses the language it is on, and then goes on", () =>
  run({}, at(2), { steered: true }, () =>
    laidOut(async () => {
      await click(find("[data-first-run-learning]"));
      await act(() => find("[data-code='ja']")!.focus());
      await press("ArrowDown");
      await press("ArrowDown");
      const on = document.activeElement!.getAttribute("data-code");
      assert.ok(on && on !== "ja", `moved, now on ${on}`);
      assert.equal(find("[data-code][aria-checked='true']")!.dataset.code, "ja", "only moved");
      await press("Enter");
      assert.equal(chapter(), "watch");
      assert.equal(find("[data-code][aria-checked='true']")!.dataset.code, on);
      await press("Enter");
      assert.equal(chapter(), "sources");
      assert.equal(saved().sublingTv.learning.split("-")[0], on);
    }),
  ));

const person = (id: string, more: object = {}) => ({
  id, name: id, avatar: null, color: "#60a5fa", isPrimary: id === "p_a", shareStremioWith: null,
  passwordHash: null, hideContent: null, lockedTabs: null, kid: null, createdAt: 1, ...more,
});
const people = (...profiles: object[]) => ({ "harbor.profiles.v1": { profiles, activeId: "p_a" } });
const inSetup = () => !!document.activeElement?.closest("[data-first-run]");

for (const [name, stored] of [
  ["the opening", {}],
  ["a step", at(3)],
] as const)
  test(`Who's watching? over ${name}: the keys are the picker's, and setup's again afterwards`, () =>
    run({}, { ...stored, ...people(person("p_a"), person("p_b")) }, { over: [ProfilePickerModal] }, async () => {
      if (!app.profiles.pickerOpen) await act(() => app.profiles.openPicker());
      const was = chapter();
      await pause(1100);
      assert.ok(find("[data-first-run]")!.hasAttribute("inert"));
      assert.ok(document.activeElement!.closest("[data-profile-picker]"), document.activeElement!.outerHTML.slice(0, 120));
      await act(() => (document.activeElement as HTMLElement).blur());
      await press("Enter");
      assert.ok(!inSetup());
      assert.equal(chapter(), was);
      await act(() => app.profiles.closePicker());
      await pause(100);
      assert.ok(!find("[data-first-run]")!.hasAttribute("inert"));
      assert.ok(inSetup());
    }));

test("a locked Pier: nothing behind the lock can be used and the PIN has the focus", () =>
  run(
    { appLock: true, profilePromptInterval: "never" },
    { ...at(3), ...people(person("p_a", { passwordHash: "x" })) },
    { over: [AppLock, ProfilePickerModal] },
    async () => {
      await pause(1100);
      assert.ok(find("[data-app-lock]"));
      const pin = () => document.activeElement?.tagName === "INPUT" && !inSetup();
      assert.ok(pin(), document.activeElement!.outerHTML.slice(0, 120));
      assert.ok(find("[data-first-run]")!.hasAttribute("inert"));
      // Whatever takes the focus away, a key brings it back and does nothing behind the lock.
      for (const el of [find("[data-first-run-next]"), find("[data-profile-picker] button")]) {
        await act(() => el?.focus());
        await press("Enter");
        assert.equal(chapter(), "taste");
        assert.ok(pin(), document.activeElement!.outerHTML.slice(0, 120));
      }
    },
  ));

/** Two clicks on the same spot; the second lands on whatever stands there by then. */
const double = async (css: string) => {
  for (const detail of [1, 2])
    await act(() =>
      void find(css)!.dispatchEvent(new window.MouseEvent("click", { detail, bubbles: true, cancelable: true })),
    );
};
test("a double click goes one step, forward and back", () =>
  run({}, at(3), {}, async () => {
    await double("[data-first-run-next]");
    assert.equal(chapter(), "yours");
    await pause(700);
    await double("[data-first-run-back]");
    assert.equal(chapter(), "taste");
    await pause(700);
    await double("[data-first-run-next]");
    assert.equal(chapter(), "yours");
  }));
