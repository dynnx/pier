import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<input id='key'><input id='name' placeholder='Name'>");
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLInputElement: dom.window.HTMLInputElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  Element: dom.window.Element,
  Event: dom.window.Event,
});
const { armFocusedTextEntry, installTextEntryListeners, readHostTextEntry } = await import(
  "../src/lib/remote/text-entry.ts"
);
const { readTyping } = await import("../src/lib/tv-link/control.ts");
const field = (id: string) => dom.window.document.getElementById(id) as HTMLInputElement;

test("a password or key never goes to the phone, also not once its letters are shown", () => {
  const stop = installTextEntryListeners();
  const key = field("key");
  key.type = "password";
  key.value = "hunter2";
  key.focus();
  key.type = "text";
  armFocusedTextEntry();
  assert.deepEqual(readHostTextEntry(), { value: "", placeholder: "", secret: true });
  assert.deepEqual(readTyping(), { label: "", secret: true, value: null });

  const name = field("name");
  name.value = "Living room";
  name.focus();
  armFocusedTextEntry();
  assert.deepEqual(readHostTextEntry(), { value: "Living room", placeholder: "Name" });

  name.setAttribute("data-bp-secret", "");
  assert.equal(readHostTextEntry()?.value, "");
  stop();
});

test("every field with a button that shows its letters says that it holds a secret", () => {
  const src = new URL("../src/", import.meta.url);
  const files = readdirSync(src, { recursive: true, encoding: "utf8" });
  let seen = 0;
  for (const file of files.filter((name) => name.endsWith(".tsx"))) {
    const code = readFileSync(new URL(file, src), "utf8");
    for (const [input] of code.matchAll(/<input\b[^]*?\/>/g)) {
      if (!/type=\{(?:(?:reveal|show\w*) \?|isPassword && show|masked \?)/.test(input)) continue;
      seen += 1;
      assert.match(input, /data-bp-secret/, file);
    }
  }
  assert.equal(seen, 8);
});
