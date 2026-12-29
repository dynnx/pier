// BUG 393: a movie un-picked in the classic welcome isn't loved any more, however the step is left.
import assert from "node:assert/strict";
import test from "node:test";
import { act, mount } from "./helpers/two-people.tsx";

// The welcome draws on a canvas and looks at what is in view; this window can't do that.
const nothing: object = new Proxy(() => nothing, { get: () => nothing, set: () => true });
Object.assign(window.HTMLCanvasElement.prototype, { getContext: () => nothing });

const { AuthProvider } = await import("../src/lib/auth.tsx");
const { OnboardingProvider } = await import("../src/lib/onboarding.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { OnboardingModal } = await import("../src/components/onboarding.tsx");
const { getVote } = await import("../src/lib/feed/preferences.ts");
const { SHARED_KEY } = await import("../src/lib/settings/profile-store.ts");
const { CLASSIC_THEME_ID } = await import("../src/lib/theme.ts");

class Unseen {
  observe() {}
  unobserve() {}
  disconnect() {}
}
for (const place of [globalThis, window])
  Object.assign(place, { IntersectionObserver: Unseen, ResizeObserver: Unseen });

const films = Array.from({ length: 12 }, (_, i) => ({
  id: `tt00000${10 + i}`,
  type: "movie",
  name: `Film ${i}`,
  poster: "https://demo.invalid/p.jpg",
}));
const buttons = () => [...document.querySelectorAll("button")];
const dots = () =>
  buttons().filter((one) => one.getAttribute("aria-label")?.startsWith("Step ")) as HTMLElement[];
const named = (name: string) =>
  buttons().find((one) => (one.getAttribute("aria-label") ?? one.textContent?.trim()) === name);
const wait = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));
async function press(button: HTMLElement | null | undefined) {
  assert.ok(button);
  await act(async () => button.click());
  await wait(60);
}
async function until<T>(find: () => T): Promise<T> {
  for (let n = 0; n < 40 && !find(); n++) await wait(100);
  return find();
}
const loved = () => films.filter((one) => getVote(one.id) === "up").length;

for (const way of ["Continue", "Back", "Skip for now", "a dot", "Skip setup"])
  test(`the taste step, left by ${way}`, async () => {
    localStorage.clear();
    localStorage.setItem(
      SHARED_KEY,
      JSON.stringify({
        accountProvider: "stremio",
        onboarded: false,
        _studioDefaultV1: true,
        theme: { preset: CLASSIC_THEME_ID },
      }),
    );
    globalThis.fetch = window.fetch = async () => Response.json({ metas: films });
    const close = await mount(
      <TraktProvider>
        <AnilistProvider>
          <SimklProvider>
            <AuthProvider>
              <OnboardingProvider>
                <OnboardingModal />
              </OnboardingProvider>
            </AuthProvider>
          </SimklProvider>
        </AnilistProvider>
      </TraktProvider>,
    );
    try {
      for (let n = 0; n < 20 && dots().length === 0; n++) {
        const last = buttons().at(-1);
        if (last) await press(last);
        await wait(400);
      }
      const taste = dots().length - 2;
      const leave = () => press(way === "a dot" ? dots().at(-1) : named(way));
      const film = () => document.querySelector<HTMLElement>("button[aria-pressed]");
      await press(dots()[taste]);
      await press(await until(film));
      await press(named("Continue"));
      assert.equal(loved(), 1);
      await press(dots()[taste]);
      await press(await until(() => document.querySelector('button[aria-pressed="true"]')));
      await leave();
      assert.equal(loved(), 0);
    } finally {
      await close();
    }
  });
