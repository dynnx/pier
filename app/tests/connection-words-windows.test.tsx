// BUG 503: the sign-in and add-on windows say what to do when there is no connection.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { createElement } = await import("react");
const { AddSourceModal } = await import("../src/components/add-source-modal.tsx");
const PLAIN = "Check your connection and try again.";

for (const [answer, says] of [
  [null, PLAIN],
  [new Response("", { status: 404 }), "Failed to fetch JSON"],
] as const)
  test(`the window for a source by link says "${says}"`, async () => {
    globalThis.fetch = window.fetch = async () => {
      if (!answer) throw new TypeError("Failed to fetch");
      return answer;
    };
    const { unmount } = await renderElement(
      createElement(AddSourceModal, { isOpen: true, onClose() {}, onSave() {} }),
    );
    try {
      const input = document.querySelector("input")!;
      const own = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype as object,
        "value",
      )!;
      await act(async () => {
        own.set!.call(input, "https://demo.invalid/rows.json");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        [...document.querySelectorAll("button")].at(-1)!.click();
        await new Promise((done) => setTimeout(done, 30));
      });
      assert.ok(document.body.textContent!.includes(says), document.body.textContent!);
    } finally {
      await unmount();
    }
  });

test("signing in to Nuvio by e-mail says it too", async () => {
  const { NuvioAuthModal } = await import("../src/components/nuvio-auth-modal.tsx");
  globalThis.fetch = window.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const { unmount } = await renderElement(createElement(NuvioAuthModal, { onClose() {} }));
  try {
    const own = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype as object,
      "value",
    )!;
    await act(async () => {
      for (const [type, value] of [
        ["email", "a@example.org"],
        ["password", "secret12"],
      ]) {
        const input = document.querySelector(`input[type="${type}"]`)!;
        own.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => {
      document
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await new Promise((done) => setTimeout(done, 60));
    });
    assert.ok(document.body.textContent!.includes(PLAIN), document.body.textContent!);
    assert.ok(!document.body.textContent!.includes("Failed to fetch"));
  } finally {
    await unmount();
  }
});

test("no other sign-in or add-on window shows an error as it came", () => {
  for (const file of [
    "components/auth-modal",
    "components/auth-modal/stremio-web-button",
    "components/nuvio-auth-modal",
    "components/onboarding/stremio-step",
    "components/installer-viewport",
    "lib/providers/use-community-picks.ts",
    "views/addons",
    "views/addons/install-modal",
    "views/big-picture/onboarding/steps/bp-step-stremio",
  ]) {
    const path = file.endsWith(".ts") ? file : `${file}.tsx`;
    const text = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
    assert.match(text, /loadErrorText\(/, file);
    assert.doesNotMatch(text, /instanceof Error \? \w+\.message :/, file);
  }
});
