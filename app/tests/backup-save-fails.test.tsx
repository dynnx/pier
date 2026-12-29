import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { after } from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";

// A made-up desktop app: the save dialog gives a place, and writing there works, fails or is
// cancelled.
const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: "http://localhost/" });
let place: string | null = "/made/up/pier.harbx";
let full = false;
const written: string[] = [];
const invoke = async (name: string, given?: { path?: string }) => {
  if (name === "plugin:dialog|save") return place;
  if (name === "save_text_file") {
    if (full) throw "write file: No space left on device (os error 28)";
    written.push(given!.path!);
  }
  if (name === "plugin:fs|exists") return false;
  return null;
};
const metadata = {
  currentWindow: { label: "main" },
  currentWebview: { label: "main", windowLabel: "main" },
};
Object.assign(dom.window, {
  __TAURI_INTERNALS__: { invoke, metadata, transformCallback: () => 0 },
});
for (const [name, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: (work: () => void) => setTimeout(work, 0),
  cancelAnimationFrame: clearTimeout,
  IS_REACT_ACT_ENVIRONMENT: true,
}))
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
// The browser's own download, which the page must not fall back to.
let clicked = 0;
dom.window.HTMLAnchorElement.prototype.click = () => void clicked++;
URL.createObjectURL = () => "blob:made-up";
URL.revokeObjectURL = () => {};

// The settings icons are pictures that only the bundler can list.
registerHooks({
  load: (url, context, next) =>
    url.endsWith("/settings/set-icon.tsx")
      ? {
          format: "module",
          shortCircuit: true,
          source:
            "export const SetIcon = () => null; export const setIconComponent = () => SetIcon;",
        }
      : next(url, context),
});

const { createRoot } = await import("react-dom/client");
const { BackupRow } = await import("../src/views/settings/backup-row.tsx");
const { SettingsProvider } = await import("../src/lib/settings.tsx");
const { ProfilesProvider } = await import("../src/lib/profiles.tsx");
const { downloadBackup } = await import("../src/lib/backup.ts");
const root = createRoot(dom.window.document.getElementById("root")!);
await act(async () =>
  root.render(
    <SettingsProvider>
      <ProfilesProvider>
        <BackupRow />
      </ProfilesProvider>
    </SettingsProvider>,
  ),
);
after(async () => {
  await act(async () => root.unmount());
  dom.window.close();
});

const page = () => dom.window.document.body.textContent ?? "";
const press = (name: RegExp) =>
  act(async () => {
    const buttons = [...dom.window.document.querySelectorAll("button")];
    const button = buttons.find((one) => name.test(one.textContent ?? ""));
    assert.ok(button, `no button ${name}`);
    button.click();
    await new Promise((done) => setTimeout(done, 50));
  });
const save = async () => {
  await press(/^(Export|Saved)$/);
  await press(/^Export \d+ sections$/);
};
const SAID = /Saved, \d/;

test("a backup that could not be written is not called saved", async () => {
  full = true;
  await assert.rejects(downloadBackup());
  assert.equal(clicked, 0);
  await save();
  assert.doesNotMatch(page(), SAID);
  assert.match(page(), /Could not build the backup file\./);
});

test("an earlier Saved goes away when the next one fails or is cancelled", async () => {
  full = false;
  await save();
  assert.match(page(), SAID);
  assert.doesNotMatch(page(), /Could not build/);
  full = true;
  await save();
  assert.doesNotMatch(page(), SAID);
  full = false;
  await save();
  assert.match(page(), SAID);
  place = null;
  await save();
  assert.doesNotMatch(page(), SAID);
  assert.doesNotMatch(page(), /Could not build/);
  assert.equal(written.length, 2);
});
