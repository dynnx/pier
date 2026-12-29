import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";
import { act } from "react";

/** What was asked of Letterboxd's bridge, with the sign-in it was asked with. */
export const asked: { what: string; token?: string }[] = [];
Reflect.set(globalThis, "__letterboxdAsked", asked);

const CLIENT = new URL("../../src/lib/stremboxd/client.ts", import.meta.url).href;
registerHooks({
  load: (url, context, next) =>
    url === CLIENT
      ? {
          format: "module",
          shortCircuit: true,
          source: `
            const asked = globalThis.__letterboxdAsked;
            export class StremboxdLoginError extends Error {}
            export async function loginLetterboxd(username) {
              asked.push({ what: "login" });
              await globalThis.__letterboxdSlow;
              return { userToken: "token-" + username, user: { id: "id-" + username, username, displayName: null } };
            }
            export async function updateLetterboxdPreferences(token) {
              asked.push({ what: "preferences", token });
            }`,
        }
      : next(url, context),
});

const tick = () => new Promise((done) => setTimeout(done, 0));

/** The real settings and the real Letterboxd provider, over what is stored on the device. */
export async function openApp(stored: Record<string, unknown>) {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  const w = dom.window as unknown as Window & typeof globalThis;
  Object.assign(w, {
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  for (const [name, value] of Object.entries({
    window: w,
    document: w.document,
    localStorage: w.localStorage,
    HTMLElement: w.HTMLElement,
    navigator: w.navigator,
    fetch: () => Promise.reject(new TypeError("offline")),
    IS_REACT_ACT_ENVIRONMENT: true,
  }))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  for (const [key, value] of Object.entries(stored))
    localStorage.setItem(key, JSON.stringify(value));
  const { createRoot } = await import("react-dom/client");
  const { SettingsProvider, useSettings } = await import("../../src/lib/settings");
  const { LetterboxdProvider, useLetterboxd } = await import("../../src/lib/stremboxd/provider");
  let settings!: ReturnType<typeof useSettings>;
  let letterboxd!: ReturnType<typeof useLetterboxd>;
  const Watch = () => {
    settings = useSettings();
    letterboxd = useLetterboxd();
    return null;
  };
  const root = createRoot(w.document.getElementById("root")!);
  const run = (step: () => unknown) =>
    act(async () => {
      void step();
      for (let i = 0; i < 5; i++) await tick();
    });
  await run(() =>
    root.render(
      <SettingsProvider>
        <LetterboxdProvider>
          <Watch />
        </LetterboxdProvider>
      </SettingsProvider>,
    ),
  );
  return {
    run,
    settings: () => settings,
    letterboxd: () => letterboxd,
    async close() {
      await act(async () => root.unmount());
      dom.window.close();
    },
  };
}
