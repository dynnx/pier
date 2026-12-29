// The first page of setup, as someone at the keyboard meets it.
import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

Object.assign(globalThis, { HTMLButtonElement: window.HTMLButtonElement });
window.HTMLCanvasElement.prototype.getContext = (() => null) as never;

const { createElement } = await import("react");
const { Welcome } = await import("../src/components/first-run/welcome/welcome.tsx");
const { OnboardingProvider } = await import("../src/lib/onboarding.tsx");
const { getUiLanguage, setUiLanguage } = await import("../src/lib/i18n/index.ts");

const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
const find = <T extends Element = HTMLElement>(css: string) => document.querySelector<T>(css);
const focused = () => document.activeElement as HTMLElement;

async function open(system: string, during: (seen: { started: string[]; skipped: string[] }) => Promise<void>) {
  Object.defineProperty(navigator, "language", { value: system, configurable: true });
  setUiLanguage("en");
  const seen = { started: [] as string[], skipped: [] as string[] };
  const { unmount } = await renderElement(
    createElement(
      OnboardingProvider,
      null,
      createElement(Welcome, {
        time: "night",
        quick: false,
        leaving: false,
        onStart: (code) => void seen.started.push(code),
        onSkip: () => void seen.skipped.push(getUiLanguage()),
      }),
    ),
  );
  await pause(1700);
  try {
    await during(seen);
  } finally {
    await unmount();
    setUiLanguage("en");
  }
}
async function press(key: string, on: Element = focused()) {
  const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(() => void on.dispatchEvent(e));
  // The browser presses a button for Enter. This page does not know that.
  if (key === "Enter" && !e.defaultPrevented) await act(() => (on as HTMLElement).click());
  await pause(120);
}
const saved = () => JSON.parse(localStorage.getItem("harbor.settings.shared") ?? "{}").uiLanguage;
const flags = () => JSON.parse(localStorage.getItem("harbor.onboarding") ?? "{}");
const picked = () => find(".pw-row [aria-checked='true']")?.lang;

test("opens in the computer's language and Enter goes on in it", () =>
  open("fr-CA", async ({ started }) => {
    assert.equal(find("h1")?.textContent, "Bonjour");
    assert.equal(document.documentElement.lang, "fr");
    assert.equal(saved(), "fr");
    assert.equal(find(".pw-start")?.textContent, "Continuer en français");
    assert.equal(focused(), find(".pw-start"));
    await press("Enter");
    assert.deepEqual(started, ["fr"]);
  }));

test("a language Pier does not have opens in English", () =>
  open("sv-SE", async () => {
    assert.equal(find("h1")?.textContent, "Hello");
    assert.equal(picked(), "en");
  }));

test("arrows change the language at once, are kept, and go on past Arabic", () =>
  open("ru-RU", async () => {
    await press("ArrowRight");
    await pause(300);
    assert.equal(picked(), "ar");
    assert.equal(find("h1")?.textContent, "مرحبا");
    assert.equal(document.documentElement.dir, "rtl");
    assert.equal(saved(), "ar");
    assert.equal(flags().languagePicked, true);
    assert.equal(focused(), find(".pw-start"), "Enter still goes on");
    await press("ArrowLeft");
    assert.equal(picked(), "ru", "the other arrow goes back");
    assert.equal(document.documentElement.dir, "ltr");
  }));

for (const [system, key] of [
  ["en-US", "ArrowRight"],
  ["en-US", "ArrowLeft"],
  ["ar-EG", "ArrowLeft"],
  ["ar-EG", "ArrowRight"],
])
  test(`${key} alone reaches every language from ${system}`, () =>
    open(system, async () => {
      const seen = [picked()];
      for (let i = 0; i < 15; i++) {
        await press(key);
        seen.push(picked());
      }
      assert.equal(new Set(seen).size, 16, seen.join(" "));
      await press(key);
      assert.equal(picked(), seen[0]);
    }));

test("on a page from right to left the left arrow goes on along the line", () =>
  open("en-US", async () => {
    await press("a");
    await pause(1000);
    assert.equal(picked(), "ar");
    await press("ArrowLeft");
    assert.equal(picked(), "hi");
  }));

test("several arrows in a row end at the last one", () =>
  open("en-US", async ({ started }) => {
    for (let i = 0; i < 3; i++)
      await act(() =>
        focused().dispatchEvent(
          new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        ),
      );
    await act(() => find(".pw-start")!.click());
    await pause(300);
    assert.equal(picked(), "de");
    assert.equal(saved(), "de");
    assert.deepEqual(started, ["de"]);
  }));

test("typing picks a language, and a letter that leads nowhere starts again", () =>
  open("en-US", async () => {
    await press("p");
    assert.equal(picked(), "pt");
    await press("o");
    await press("l");
    assert.equal(picked(), "pl");
    await press("d");
    assert.equal(picked(), "de");
  }));

test("up and down go through skip, continue, the line and the big list", () =>
  open("en-US", async ({ started }) => {
    await press("ArrowDown");
    assert.equal(focused().lang, "en");
    assert.equal(focused().getAttribute("role"), "radio");
    await press("ArrowRight");
    assert.equal(focused().lang, "es", "focus moves along with the choice");
    await press("Enter");
    assert.deepEqual(started, ["es"]);
    await press("ArrowDown");
    assert.equal(focused(), find(".pw-all"));
    for (let i = 0; i < 4; i++) await press("ArrowUp");
    assert.equal(focused(), find(".pw-skip"));
  }));

test("the big list: arrows only move, Escape leaves everything, Enter picks", () =>
  open("en-US", async () => {
    await act(() => find(".pw-all")!.click());
    assert.equal(focused().closest(".pw-list") !== null, true);
    await press("ArrowRight");
    assert.equal(focused().lang, "es");
    assert.equal(picked(), "en");
    await press("Escape");
    assert.equal(find(".pw-list"), null);
    assert.equal(picked(), "en");
    assert.equal(focused(), find(".pw-all"));
    await act(() => find(".pw-all")!.click());
    await press("j");
    await press("Enter");
    assert.equal(find(".pw-list"), null);
    assert.equal(picked(), "ja");
    assert.equal(focused(), find(".pw-start"));
    await pause(300);
    assert.equal(find("h1")?.textContent, "こんにちは");
  }));

test("skipping keeps the language on the page", () =>
  open("it-IT", async ({ skipped }) => {
    await act(() => find(".pw-skip")!.click());
    await pause(50);
    assert.deepEqual(skipped, ["it"]);
    assert.equal(saved(), "it");
  }));

test("every name in the line and in the big list says its own language", () =>
  open("en-US", async () => {
    assert.equal(document.querySelectorAll(".pw-row [role='radio'][lang]").length, 16);
    assert.equal(document.querySelectorAll(".pw-row [tabindex='0']").length, 1);
    await act(() => find(".pw-all")!.click());
    assert.equal(document.querySelectorAll(".pw-list [role='radio'][lang]").length, 16);
    assert.ok(find("[data-local-keyboard] [data-tv-modal-close]"), "a remote's Back closes it");
  }));
