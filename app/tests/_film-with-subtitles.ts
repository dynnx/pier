import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

export const dom = new JSDOM("<!doctype html><div id=host></div>", {
  pretendToBeVisual: true,
  url: "http://pier.test/",
});
const page = dom.window as unknown as Record<string, unknown>;
for (const name of [
  "document",
  "location",
  "Event",
  "EventTarget",
  "HTMLElement",
  "HTMLMediaElement",
  "AbortController",
  "AbortSignal",
])
  (globalThis as Record<string, unknown>)[name] = page[name];
Object.assign(globalThis, {
  window: dom.window,
  self: dom.window,
  MediaError: {},
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
});
Object.defineProperty(dom.window.HTMLMediaElement.prototype, "error", {
  configurable: true,
  get: () => null,
});
dom.window.HTMLMediaElement.prototype.load = () => {};
dom.window.HTMLMediaElement.prototype.pause = () => {};

export const SUBTITLE = "1\n00:00:01,000 --> 00:00:03,000\nHello\n";
export const signIn = {
  Authorization: "Bearer film-secret",
  Cookie: "s=film-secret",
  "X-Emby-Token": "film-secret",
  Referer: "https://films.example/watch?token=film-secret",
};
const elsewhere = ["https://subs.example/with-the-film.srt", "https://subs.example/chosen.srt"];

/**
 * Opens a film that has a sign-in, with one subtitle of another site from the start and one chosen
 * later. `asked` has every request for a subtitle, as it leaves the page. No site sends anything on
 * here: the sign-in must not even be in the first request.
 */
export async function filmWithSubtitles(asked: { url: string }[]): Promise<void> {
  // The picture-in-picture window inlines a stylesheet, which only Vite can load.
  const hooks = registerHooks({
    resolve: (specifier, context, next) =>
      specifier.endsWith("/pip")
        ? { url: "data:text/javascript,export const mountCustomPip = () => {};", shortCircuit: true }
        : next(specifier, context),
  });
  const { createHtml5Bridge } = await import("../src/lib/player/html5/bridge.ts").finally(() =>
    hooks.deregister(),
  );
  const bridge = createHtml5Bridge();
  bridge.attach(dom.window.document.getElementById("host")!);
  try {
    await bridge.load({
      url: "https://films.example/film.mp4",
      headers: signIn,
      subtitles: [{ url: elsewhere[0], lang: "en" }],
    });
    await bridge.addSubtitle(elsewhere[1], "en", "Chosen", true);
    for (let i = 0; i < 100 && asked.length < 2; i++)
      await new Promise((done) => setTimeout(done, 10));
    assert.deepEqual(asked.map((one) => one.url).sort(), [...elsewhere].sort());
    assert.doesNotMatch(JSON.stringify(asked), /film-secret|films\.example/);
  } finally {
    bridge.destroy();
    dom.window.close();
  }
}
