// "How do you want to watch?" as somebody uses it: with keys and a mouse, there and back.
import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  chapter,
  click,
  find,
  openFirstRun,
  pause,
  press,
  saved,
} from "./helpers/first-run-dom.tsx";

const learning = () => learn().getAttribute("aria-checked") === "true";
const just = () => find("[data-first-run-just]")!;
const learn = () => find("[data-first-run-learning]")!;
const next = () => find("[data-first-run-next]")!;
const lang = () => find("[data-code][aria-checked='true']")?.getAttribute("data-code");
const has = (el: Element | null) => document.activeElement === el;
const focus = () => `focus on ${document.activeElement?.outerHTML.slice(0, 160)}`;

async function onStep(before: object | undefined, run: (seen: { done: number }) => Promise<void>) {
  const { seen, unmount } = await openFirstRun(before);
  try {
    await click(find("[data-first-run-start]"));
    await click(find("[data-first-run-next]"));
    await pause(60);
    assert.equal(chapter(), "watch");
    await run(seen);
  } finally {
    await unmount();
  }
}
const learns = (code: string) => ({ sublingTv: { on: true, learning: code, native: "en" } });
const goesOn = () => assert.equal(chapter(), "sources");

test("a language is only chosen after I'm learning a language", () =>
  onStep({}, async () => {
    assert.equal(learning(), false);
    assert.equal(lang(), undefined);
    await click(learn());
    assert.equal(learning(), true);
    assert.equal(lang(), "ja");
    assert.match(find("[data-code='ja']")!.textContent!, /Japanese/);
    assert.ok(!find("[data-code='en']"), "not Pier's own language");
    assert.equal(saved().sublingTv.on, false, "only going on saves it");
  }));

test("Just watch has the focus; one press saves it and goes on", () =>
  onStep({}, async () => {
    assert.ok(has(just()), focus());
    await press("Enter");
    assert.equal(saved().sublingTv.on, false);
    assert.deepEqual(saved().preferredSubLangs, ["English"]);
    goesOn();
  }));

test("learning chosen: Enter goes on with Japanese", () =>
  onStep({}, async () => {
    await act(() => learn().focus());
    await press("Enter");
    assert.ok(has(learn()), focus());
    assert.equal(learning(), true);
    await press("Enter");
    assert.equal(saved().sublingTv.on, true);
    assert.equal(saved().sublingTv.learning, "ja");
    goesOn();
  }));

test("a language in the list turns learning on, and Enter on it goes on", () =>
  onStep({}, async () => {
    await act(() => find("[data-code='ko']")!.focus());
    assert.equal(lang(), undefined, "only looked at");
    await press("Enter");
    assert.equal(lang(), "ko");
    assert.ok(learning());
    await press("Enter");
    assert.equal(saved().sublingTv.learning, "ko");
    goesOn();
  }));

/** What a browser does with a key that is held down: it presses the button again and again. */
async function hold(ms: number) {
  for (const end = performance.now() + ms; performance.now() < end; await pause(30)) {
    const on = document.activeElement as HTMLElement;
    const e = new window.KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    await act(() => void on.dispatchEvent(e));
    if (!e.defaultPrevented) await click(on);
  }
  await act(() => void window.dispatchEvent(new window.KeyboardEvent("keyup", { key: "Enter" })));
}

for (const settings of [{}, learns("ko")])
  test(`Enter held down on Get started stops at the first question (${JSON.stringify(settings)})`, async () => {
    const { unmount } = await openFirstRun(settings);
    try {
      const before = JSON.stringify(saved().sublingTv);
      await press("Enter");
      await hold(900);
      assert.equal(chapter(), "into");
      assert.equal(JSON.stringify(saved().sublingTv), before);
      await click(next());
      assert.equal(chapter(), "watch");
    } finally {
      await unmount();
    }
  });

test("back from the next step: the question again, with its answer; Just watch takes it back", () =>
  onStep(undefined, async () => {
    await act(() => learn().focus());
    await press("Enter");
    await press("Enter");
    await pause(100);
    await click(find("[data-first-run-back]"));
    await pause(100);
    assert.equal(chapter(), "watch");
    assert.ok(has(learn()), focus());
    await click(just());
    await click(next());
    assert.equal(saved().sublingTv.on, false);
    assert.equal(saved().sublingInPlayer, false);
    goesOn();
  }));

test("somebody who learns with Subling finds their language", () =>
  onStep(learns("ko"), async () => {
    assert.ok(has(learn()), focus());
    assert.equal(lang(), "ko");
    await press("Enter");
    assert.equal(saved().sublingTv.learning, "ko");
  }));

test("a learned language that is not in the list stands first in it and is kept", () =>
  onStep(learns("nl"), async () => {
    assert.equal(lang(), "nl");
    await click(find("[data-code='fr']"));
    assert.equal(lang(), "fr");
    await click(find("[data-code='nl']"));
    assert.equal(lang(), "nl");
    await click(next());
    assert.equal(saved().sublingTv.learning, "nl");
  }));

for (const ui of ["es", "ar", "ja", "ru"])
  test(`${ui}: its own subtitles, never its own language to learn`, () =>
    onStep({ uiLanguage: ui }, async () => {
      await act(() => learn().focus());
      await press("Enter");
      assert.ok(has(learn()), focus());
      assert.equal(lang(), ui === "ja" ? "en" : "ja");
      assert.ok(!find(`[data-code='${ui}']`));
      await click(just());
      await click(next());
      const name = { es: "Spanish", ar: "Arabic", ja: "Japanese", ru: "Russian" }[ui];
      assert.deepEqual(saved().preferredSubLangs, [name, "English"]);
    }));

test("skipping before an answer: plain subtitles in Pier's own language, which nobody saves", () =>
  onStep({ uiLanguage: "es", languagesSaid: {} }, async (seen) => {
    await click(find("[data-first-run-skip]"));
    await pause(700);
    assert.equal(seen.done, 1);
    assert.equal(saved().sublingTv.on, false);
    assert.deepEqual(saved().preferredSubLangs, ["Spanish", "English"]);
    assert.deepEqual(saved().languagesSaid, {}, "worked out, not chosen");
  }));
test("skipping in settings from before leaves the subtitles as they were", () =>
  onStep({ uiLanguage: "es" }, async () => {
    await click(find("[data-first-run-skip]"));
    await pause(700);
    assert.deepEqual(saved().preferredSubLangs, ["English"]);
  }));
test("skipping leaves a list of subtitle languages somebody made as it is", () =>
  onStep({ uiLanguage: "es", preferredSubLangs: ["French"] }, async () => {
    await click(find("[data-first-run-skip]"));
    assert.deepEqual(saved().preferredSubLangs, ["French"]);
  }));

test("the picture shows the answer: one line, or both with a word's meaning", () =>
  onStep({}, async () => {
    const pier = () => find("[data-pier-window]")!.textContent!;
    const own = "Have you eaten breakfast yet?";
    assert.ok(pier().includes(own));
    assert.ok(!pier().includes("朝"));
    await click(learn());
    assert.ok(pier().includes("朝") && pier().includes(own));
    await click(find("[data-code='ko']"));
    assert.match(pier(), /아침/);
  }));
