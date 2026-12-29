// The setup with one Pier window that follows every answer: seven steps, each saving Pier's own settings.
import assert from "node:assert/strict";
import test from "node:test";
import { act, app, chapter, click, find, openFirstRun, pause, press, saved } from "./helpers/first-run-dom.tsx";

const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
const { getVoteEntries } = await import("../src/lib/feed/preferences.ts");
const flags = () => JSON.parse(localStorage.getItem("harbor.onboarding") ?? "{}");
const at = (n: number, more: object = {}) => ({
  "harbor.onboarding": {
    onboarded: false,
    nudges: {},
    setup: {
      flow: 2, at: n, seen: n, film: "ja", picked: false, learning: false, answered: true,
      before: SUBLING_TV_DEFAULTS, without: true, picks: [], voted: [], extras: {}, ...more,
    },
  },
});
const open = async (
  body: (seen: { done: number }) => Promise<void>,
  stored: Record<string, object> = {},
  settings?: object,
) => {
  const { seen, unmount } = await openFirstRun(settings, stored);
  try {
    await body(seen);
  } finally {
    await unmount();
  }
};
const next = () => click(find("[data-first-run-next]"));
const into = (id: string) => find<HTMLButtonElement>(`[data-into="${id}"]`);
const chosen = () => [...document.querySelectorAll("[data-into][aria-pressed='true']")].map((b) => b.getAttribute("data-into"));
/** The Pier in its window. */
const pier = () => find("[data-pier-window]")!;
const menu = () => [...pier().querySelectorAll("[data-menu-item]")].map((b) => b.getAttribute("data-menu-item"));
const rows = () => [...pier().querySelectorAll("[data-row]")].map((b) => b.getAttribute("data-row"));

test("seven steps, one window that stays, and at the end nothing is left over", () =>
  open(async (seen) => {
    const window_ = pier();
    assert.ok(window_.closest("[inert][aria-hidden='true']"), "nothing in it can be reached");
    assert.equal(chapter(), "welcome");
    assert.ok(document.activeElement === find("[data-first-run-start]"));
    await click(find("[data-first-run-start]"));
    for (const step of ["into", "watch", "sources", "taste", "yours", "things"]) {
      await pause(80);
      assert.equal(chapter(), step);
      assert.ok(pier() === window_, "the same window");
      assert.ok(document.activeElement?.closest("[data-first-run-body]"), `${step}: the focus is on its first choice`);
      await next();
    }
    await pause(900);
    assert.equal(seen.done, 1);
  }));

test("what somebody is into is in the menu at once, and in Pier's own after going on", () =>
  open(async () => {
    await click(find("[data-first-run-start]"));
    await pause(80);
    assert.deepEqual(chosen(), ["anime", "movies", "shows"]);
    assert.ok(!menu().includes("manga"));
    await click(into("manga"));
    await click(into("movies"));
    assert.ok(menu().includes("manga") && !menu().includes("movies"));
    assert.ok(rows().includes("manga") && !rows().includes("movies"));
    assert.deepEqual(saved().navCustomization.hidden, [], "only going on saves it");
    await next();
    const hidden = saved().navCustomization.hidden;
    assert.ok(!hidden.includes("manga") && !hidden.includes("anime") && !hidden.includes("shows"));
    for (const id of ["movies", "live"]) assert.ok(hidden.includes(id), id);
    for (const id of ["home", "library", "discover", "calendar"]) assert.ok(!hidden.includes(id), id);
  }));

test("Just start changes nothing, also after looking at the first question", () =>
  open(async (seen) => {
    await click(find("[data-first-run-start]"));
    await pause(80);
    await click(find("[data-first-run-back]"));
    await pause(80);
    assert.equal(chapter(), "welcome");
    await click(find("[data-first-run-skip]"));
    await pause(900);
    assert.equal(seen.done, 1);
    assert.deepEqual(saved().navCustomization.hidden, []);
    assert.equal(saved().sublingTv.on, false);
    assert.equal(saved().theme.preset, "studio");
  }));

test("skipped on the question itself: a choice made there counts, none changes nothing", async () => {
  for (const touch of [false, true])
    await open(async () => {
      await click(find("[data-first-run-start]"));
      await pause(80);
      if (touch) await click(into("sports") ?? into("manga"));
      await click(find("[data-first-run-skip]"));
      assert.equal(saved().navCustomization.hidden.includes("live"), touch);
    });
});

test("I already use Pier goes to the last step and answers nothing", () =>
  open(async () => {
    const before = JSON.stringify(saved().sublingTv);
    await click(find("[data-known]"));
    await pause(80);
    assert.equal(chapter(), "things");
    assert.ok(find("[data-first-run-github]"));
    assert.ok(menu().includes("live"), "the menu Pier has");
    await click(find("[data-first-run-back]"));
    assert.equal(chapter(), "yours");
    assert.equal(JSON.stringify(saved().sublingTv), before);
    assert.deepEqual(saved().navCustomization.hidden, []);
  }));

test("the subtitle size and both languages are the ones in Settings", () =>
  open(async () => {
    const size = (n: number) => find(`[data-size='${n}']`);
    assert.equal(size(1)!.getAttribute("aria-checked"), "true");
    await click(size(2));
    assert.equal(saved().subFontSize, 42);
    assert.equal(saved().sublingTv.size, "large");
    assert.ok(!find("[data-both]"), "only while learning");
    await click(find("[data-first-run-learning]"));
    assert.equal(find("[data-both]")!.getAttribute("aria-checked"), "true");
    await click(find("[data-both]"));
    await next();
    assert.equal(saved().sublingTv.on, true);
    assert.equal(saved().sublingTv.translation, false);
    assert.equal(saved().sublingTv.size, "large");
    assert.equal(saved().sublingInPlayer, true);
  }, at(2, { answered: false, seen: 5 })));

test("Just watch: no Subling on screen or in the settings, also in the player's picture", () =>
  open(async () => {
    assert.ok(!pier().querySelector("img[alt='Subling']"));
    assert.ok(!find("[data-code][aria-checked='true']"));
    await next();
    assert.equal(saved().sublingTv.on, false);
    assert.equal(saved().sublingInPlayer, false);
  }, at(2, { answered: false, seen: 5 })));

test("the menu's place is the one in Settings", () =>
  open(async () => {
    const pick = (id: string) => click(find(`[data-menu='${id}']`));
    assert.equal(find("[data-menu='classic']")!.getAttribute("aria-checked"), "true");
    await pick("floating");
    assert.deepEqual([saved().studioMenuStyle, saved().studioMenuHidden], ["floating", false]);
    assert.ok(pier().querySelector("[data-studio-menu-panel='floating']"));
    await pick("icons");
    assert.equal(saved().studioMenuHidden, true);
    assert.ok(pier().querySelector("[data-icon-rail]"));
    await pick("top");
    assert.equal(saved().theme.menuPosition, "top");
    assert.equal(saved().theme.topBarStyle, "apple");
    assert.ok(pier().querySelector("[data-studio-topnav='apple']"));
    await pick("classic");
    assert.deepEqual([saved().theme.menuPosition, saved().studioMenuStyle, saved().studioMenuHidden], ["left", "classic", false]);
  }, at(4)));

test("a menu that is only looked at is shown and not saved", () =>
  open(async () => {
    const root = document.documentElement;
    await act(() => find("[data-menu='floating']")!.focus());
    assert.ok(pier().querySelector("[data-studio-menu-panel='floating']"));
    assert.equal(root.dataset.studioMenu, "floating");
    assert.equal(root.dataset.classicSide, undefined, "a floating panel is drawn as one");
    assert.equal(saved().studioMenuStyle, "classic");
    await next();
    assert.ok(pier().querySelector("[data-studio-menu-panel='classic']"));
    assert.equal(root.dataset.studioMenu, "classic");
    assert.equal(root.dataset.classicSide, "open");
  }, at(4)));

test("a theme with a menu of its own offers no places for it", () =>
  open(async () => {
    assert.ok(!find("[data-menu]"));
    assert.ok(find("[data-look]"));
  }, at(4), { _studioDefaultV1: true, theme: { preset: "cool-grey", ownLayouts: true } }));

test("five picks and no more; the newest leads Home; going on makes them loved", () =>
  open(async () => {
    const posters = () => [...document.querySelectorAll<HTMLElement>("[data-first-run-taste]")];
    assert.ok(posters().length > 40);
    for (const p of posters().slice(0, 6)) await click(p);
    assert.equal(posters().filter((p) => p.getAttribute("aria-pressed") === "true").length, 5);
    assert.match(find("[data-first-run-say]")!.textContent!, /5 of 5/);
    const fifth = posters()[4].getAttribute("aria-label")!;
    assert.match(pier().querySelector("[data-studio-hero]")!.textContent!, new RegExp(fifth.replace(/[^\w ]/g, ".")));
    await next();
    assert.equal(getVoteEntries().filter((v) => v.vote === "up").length, 5);
  }, at(3)));

test("Bring your things: free Live TV asks first, and only what was chosen is on", () =>
  open(async () => {
    const extra = (id: string) => find(`[data-extra='${id}']`)!;
    assert.equal(extra("live").getAttribute("aria-pressed") ?? extra("live").getAttribute("aria-checked"), "false");
    await click(extra("live"));
    for (let i = 0; i < 100 && !find("[data-setup-dialog]"); i++) await pause(20);
    assert.ok(find("[data-setup-dialog]"));
    const { readPlaylists } = await import("../src/lib/iptv/playlists-store.ts");
    assert.equal(readPlaylists().length, 0);
    await click(find("[data-setup-dialog] [data-dialog-done]"));
    await pause(50);
    assert.ok(!find("[data-setup-dialog]"));
    assert.ok(document.activeElement === extra("live"), "back where it was opened");
  }, at(5)));

test("Bring your things: a child's profile takes an age, and nobody is switched to it", () =>
  open(async () => {
    const extra = () => find("[data-extra='kid']")!;
    const me = app.profiles.activeProfile!.id;
    await click(extra());
    await click(find("[data-age='5']"));
    const kid = app.profiles.profiles.find((p) => p.kid)!;
    assert.equal(kid.kid!.age, 5);
    assert.ok(kid.name);
    assert.equal(app.profiles.activeProfile!.id, me);
    assert.equal(extra().getAttribute("aria-checked"), "true");
    assert.ok(document.activeElement === extra());
  }, at(5)));

test("signing in that brings a menu along: it stays as it came", () =>
  open(
    async () => {
      await act(() =>
        app.settings.update((s) => ({
          navCustomization: { ...s.navCustomization, hidden: ["anime", "movies"] },
        })),
      );
      await click(find("[data-first-run-back]"));
      for (let i = 0; i < 4; i++) await click(find("[data-first-run-back]"));
      assert.equal(chapter(), "into");
      assert.ok(
        !chosen().includes("anime") && chosen().includes("shows") && chosen().includes("live"),
      );
      await next();
      assert.deepEqual([...saved().navCustomization.hidden].sort(), ["anime", "movies"]);
    },
    at(5, { into: ["anime"] }),
  ));

test("closed halfway: the same step and the same answers, also from the version before", async () => {
  const pick = { id: "tt1", name: "One", type: "series", kind: "anime" };
  await open(
    async () => {
      assert.equal(chapter(), "taste");
      assert.equal(flags().setup.flow, 3);
      assert.match(find("[data-first-run-say]")!.textContent!, /1 of 5/);
      await click(find("[data-first-run-back]"));
      await click(find("[data-first-run-back]"));
      assert.deepEqual(
        chosen(),
        ["anime", "ebook"].filter((id) => into(id)),
      );
    },
    at(3, { into: ["anime", "ebook"], picks: [pick] }),
  );
  await open(
    async () => {
      assert.equal(chapter(), "taste");
      assert.match(find("[data-first-run-say]")!.textContent!, /1 of 5/);
      for (let i = 0; i < 2; i++) await next();
      assert.equal(chapter(), "things");
      await next();
      assert.deepEqual(saved().navCustomization.hidden, []);
    },
    at(4, { flow: undefined, picks: [pick] }),
  );
});

test("without internet every picture has a name in its place", () =>
  open(async () => {
    await act(() =>
      document.querySelectorAll("[data-first-run] img").forEach((i) => void i.dispatchEvent(new window.Event("error"))),
    );
    assert.match(find("[data-first-run-taste]")!.textContent!, /\w/);
    assert.match(pier().textContent!, /Attack on Titan/);
  }, at(3)));

test("Enter on a chosen answer goes on; on another it chooses", () =>
  open(async () => {
    await act(() => find("[data-first-run-learning]")!.focus());
    await press("Enter");
    assert.equal(chapter(), "watch");
    await press("Enter");
    assert.equal(chapter(), "sources");
    assert.equal(saved().sublingTv.on, true);
  }, at(2)));

// What the breaker found: an answer changed on a second visit, left backwards, or never given.
const known = () => click(find("[data-known]"));
const back = () => click(find("[data-first-run-back]"));
const last = () => click([...document.querySelectorAll<HTMLElement>("[data-step-bar]")].at(-1));
const skip = () => click(find("[data-first-run-skip]"));
const settle = () => pause(60);

for (const [was, now, on] of [["learning", "just", false], ["just", "learning", true]] as const)
  for (const [how, leave] of [
    ["skipping", skip],
    ["the bar, a step earlier", async () => (await back(), await last())],
  ] as const)
    test(`the answer changed to ${now} counts after ${how}`, () =>
      open(async () => {
        await click(find(`[data-first-run-${was}]`));
        await next();
        await settle();
        await back();
        await settle();
        assert.equal(saved().sublingTv.on, !on);
        await click(find(`[data-first-run-${now}]`));
        await leave();
        await settle();
        assert.equal(saved().sublingTv.on, on);
      }, at(2, { answered: false, seen: 5 })));

test("a chosen page counts when the bar goes past the question from Hello", () =>
  open(async () => {
    await click(into("manga"));
    await back();
    await settle();
    await last();
    await settle();
    assert.ok(!saved().navCustomization.hidden.includes("manga"));
    assert.ok(saved().navCustomization.hidden.includes("live"));
  }, at(1, { seen: 5, into: ["anime", "movies", "shows"] })));

test("closed on the untouched first question, then skipped: nothing is hidden", () =>
  open(async () => {
    await skip();
    assert.deepEqual(saved().navCustomization.hidden, []);
  }, { "harbor.onboarding": { ...at(1, { into: ["anime", "movies", "shows"] })["harbor.onboarding"], languagePicked: true } }));

test("closed after choosing there, then skipped: the choice is kept", () =>
  open(async () => {
    await click(into("manga"));
    await settle();
    const { setup } = flags();
    assert.equal(setup.tried.into, true);
  }, at(1, { into: ["anime", "movies", "shows"] })));

test("I already use Pier: a look at the first question hides nothing", () =>
  open(async () => {
    await known();
    await settle();
    for (let i = 0; i < 5; i++) await back();
    assert.equal(chapter(), "into");
    assert.ok(chosen().includes("manga") && chosen().includes("music"));
    await last();
    await settle();
    assert.deepEqual(saved().navCustomization.hidden, []);
  }));

test("a language chosen and Pier closed on Hello: the usual three are chosen, not everything", () =>
  open(async () => {
    await click(find("[data-first-run-start]"));
    await settle();
    assert.deepEqual(chosen(), ["anime", "movies", "shows"]);
  }, { "harbor.onboarding": { onboarded: false, nudges: {}, languagePicked: true } }));

test("setup run again starts from the whole menu", () =>
  open(async () => {
    await click(find("[data-first-run-start]"));
    await settle();
    assert.ok(chosen().length > 6);
  }, { "harbor.onboarding": { onboarded: false, nudges: {}, languagePicked: true, again: true } }));

const second = (el: HTMLElement | null) =>
  act(() => void el!.dispatchEvent(new window.MouseEvent("click", { detail: 2, bubbles: true, cancelable: true })));

test("a child is called Kids, and a second click on the age presses nothing else", () =>
  open(async () => {
    await pause(650);
    await click(find("[data-extra='kid']"));
    await click(find("[data-age='7']"));
    assert.equal(app.profiles.profiles.at(-1)!.name, "Kids");
    await second(find("[data-extra='live']"));
    assert.ok(find("[data-first-run-back][data-tv-modal-close]"), "nothing opened over it");
  }, at(5)));
