// The first page, the way on from it, and back.
import assert from "node:assert/strict";
import test from "node:test";
import { act, chapter, click, find, openFirstRun, pause, press, saved } from "./helpers/first-run-dom.tsx";

const start = () => find("[data-first-run-start]");
const back = () => find("[data-first-run-back]");
const open = async (run: () => Promise<void>, settings?: object) => {
  const { unmount } = await openFirstRun(settings);
  try {
    await run();
  } finally {
    await unmount();
  }
};

test("Get started has the focus and leads to the first step", () =>
  open(async () => {
    assert.equal(chapter(), "welcome");
    assert.ok(document.activeElement === start());
    await press("Enter");
    assert.equal(chapter(), "into");
    await pause(60);
    assert.ok(document.activeElement === find("[data-into]"));
  }));

test("a second click right after it answers nothing", () =>
  open(async () => {
    const twice = (detail: number) =>
      act(() =>
        void find("[data-first-run-next]")!.dispatchEvent(
          new window.MouseEvent("click", { detail, bubbles: true, cancelable: true }),
        ),
      );
    await twice(1);
    await twice(2);
    assert.equal(chapter(), "into");
    await pause(650);
    await twice(1);
    assert.equal(chapter(), "watch");
  }));

for (const wait of [30, 200, 600])
  test(`back after ${wait} ms: the first page again, and Enter goes on`, () =>
    open(async () => {
      await click(start());
      await pause(wait);
      await click(back());
      await pause(60);
      assert.equal(chapter(), "welcome");
      assert.ok(document.activeElement === start());
      await press("Enter");
      assert.equal(chapter(), "into");
    }));

test("I already use Pier goes to the accounts and changes nothing about Subling", () =>
  open(async () => {
    const before = JSON.stringify(saved().sublingTv);
    await click(find("[data-known]"));
    assert.equal(chapter(), "things");
    for (let i = 0; i < 4; i++) await click(back());
    assert.equal(chapter(), "watch", "the question can still be answered");
    assert.equal(JSON.stringify(saved().sublingTv), before);
  }));

test("sixteen languages in the open: the computer's own is chosen, and one press changes it", () =>
  open(async () => {
    const all = () => [...document.querySelectorAll<HTMLElement>("[data-language]")].map((b) => b.dataset.language);
    const chosen = () => find("[data-language][aria-checked='true']")?.dataset.language;
    const order = all();
    assert.equal(order.length, 16);
    assert.equal(chosen(), "en");
    for (const [code, words] of [["es", /Todo lo que ves/], ["de", /Alles, was du schaust/]] as const) {
      await click(find(`[data-language='${code}']`));
      await pause(300);
      assert.equal(saved().uiLanguage, code);
      assert.equal(chosen(), code);
      assert.match(find("[data-first-run-say]")!.textContent!, words);
    }
    assert.deepEqual(all(), order, "nothing moves under the pointer");
  }));

test("skipped here: subtitles in Pier's own language, and it ends", async () => {
  const { seen, unmount } = await openFirstRun({ uiLanguage: "es", languagesSaid: {} });
  try {
    await click(find("[data-first-run-skip]"));
    await pause(700);
    assert.equal(seen.done, 1);
    assert.deepEqual(saved().preferredSubLangs, ["Spanish", "English"]);
  } finally {
    await unmount();
  }
});

test("the Pier behind it is only a picture, and nothing in it is made up", () =>
  open(async () => {
    const page = find("[data-pier-window]")!;
    assert.ok(page.matches("[inert][aria-hidden='true']"));
    assert.ok(page.querySelector("[data-studio-hero]"));
    assert.doesNotMatch(page.querySelector("[data-studio-hero]")!.textContent!, /Frieren|Vinland/);
    assert.ok(!page.querySelector(".sports-hub-row"));
    assert.ok(document.activeElement === start());
  }));
