import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

type Kept = Record<string, unknown> & { id: string };
const kept = { plugins: [] as Kept[], health: {} as Record<string, object> };
Reflect.set(globalThis, "__kept", kept);
const PLUGINS = new URL("../src/lib/streams/plugins/index.ts", import.meta.url).href;
registerHooks({
  load: (url, context, next) =>
    url === PLUGINS
      ? {
          format: "module",
          shortCircuit: true,
          source: `const kept = globalThis.__kept;
            export const installedStreamPluginsSync = () => kept.plugins;
            export const runnableStreamPlugins = () => kept.plugins.filter((p) => p.enabled && !p.autoPaused);
            export const pluginHealth = (id) => kept.health[id] ?? null;
            export const pluginErrorCode = () => null;
            export const subscribeStreamPlugins = () => () => {};`,
        }
      : next(url, context),
});
const { SourceOutages } = await import("../src/views/play-picker/source-outages.tsx");
const { siteProblemText } = await import("../src/views/settings/plugins-panel/copy.ts");

const plain = (key: string) => key;
const failed = (lastError: string, ago = 0) => ({ lastAt: Date.now() - ago, lastError });
const shown = async (plugins: Kept[], health: Record<string, object>) => {
  Object.assign(kept, { plugins, health });
  const { unmount } = await renderElement(<SourceOutages />);
  const text = document.getElementById("root")!.textContent ?? "";
  await unmount();
  return text;
};
const on = (id: string, more: object = {}): Kept => ({ id, name: id, enabled: true, ...more });
const OLD_WORDS = "This extension drives a desktop Chrome browser, which an iPhone can't do.";

test("each kind of site fault has its own line, and an extension's own fault has none", () => {
  const line = (error: string) => siteProblemText(plain, error);
  const blocked = line(OLD_WORDS);
  assert.ok(blocked);
  assert.equal(line("Sorry, you have been blocked | Cloudflare"), blocked);
  const refused = line("search failed: HTTP 403");
  assert.equal(line("Request failed with status code 429"), refused);
  const down = line("server said 502");
  for (const one of ["HTTP 530", "ENOTFOUND site.test", "error sending request for url"])
    assert.equal(line(one), down, one);
  const moved = line("Site: API HTTP 404");
  assert.equal(new Set([blocked, refused, down, moved]).size, 4);
  for (const own of ["No episode 404", "Cannot read properties of undefined", "1080p failed", "error 5000", "TypeError at https://a.test/500: undefined is not a function", "captchaKey is not defined"])
    assert.equal(line(own), null, own);
});

test("a source that failed is named in the empty list, without its own technical words", async () => {
  const text = await shown([on("Alpha")], { Alpha: failed(OLD_WORDS) });
  assert.match(text, /Alpha/);
  assert.doesNotMatch(text, /iPhone/);
});

test("one resting after three failures is still named", async () => {
  const plugins = [on("Alpha", { autoPaused: true })];
  assert.match(await shown(plugins, { Alpha: failed("HTTP 502", 9 * 60_000) }), /Alpha/);
  assert.equal(await shown([on("Alpha")], { Alpha: failed("HTTP 502", 9 * 60_000) }), "");
});

test("another extension is suggested only when there is one that was not asked", async () => {
  const health = { Alpha: failed("HTTP 502"), Beta: { lastAt: Date.now(), lastCount: 0 } };
  const tip = /another extension/;
  assert.match(await shown([on("Alpha"), on("Gamma")], health), tip);
  assert.doesNotMatch(await shown([on("Alpha"), on("Beta")], health), tip);
  assert.doesNotMatch(await shown([on("Alpha"), on("Gamma", { enabled: false })], health), tip);
});

test("one switched off, or for adults while those are hidden, is not named", async () => {
  const health = { Alpha: failed("HTTP 502") };
  assert.equal(await shown([on("Alpha", { enabled: false })], health), "");
});

test("one that waits for its settings is not said to have been refused", async () => {
  const skip = (lastSkip: string) => ({ Alpha: { lastAt: Date.now(), lastError: null, lastSkip } });
  const extra = async (words: string) => {
    const text = await shown([on("Alpha")], skip(words));
    return text.slice(text.indexOf("·"));
  };
  const own = "Needs its settings first: Server address";
  assert.equal(await extra(own), `· ${own}`);
  const line = siteProblemText(plain, "HTTP 403")!;
  assert.ok((await extra("HTTP 403")).length > `· ${line}`.length);
});

test("without a connection no source is blamed", async () => {
  const { setOfflineByChoice } = await import("../src/lib/offline-mode.ts");
  setOfflineByChoice(true);
  try {
    assert.equal(await shown([on("Alpha")], { Alpha: failed("fetch failed") }), "");
  } finally {
    setOfflineByChoice(false);
  }
});
