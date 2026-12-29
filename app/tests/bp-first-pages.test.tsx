// The first two pages of setup on a TV: hello and the language, then "How do you want to watch?".
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { act, mount, now, wait } from "./helpers/two-people.tsx";

window.HTMLCanvasElement.prototype.getContext = (() => null) as never;
Object.assign(globalThis, {
  HTMLButtonElement: window.HTMLButtonElement,
  MutationObserver: (window as unknown as typeof globalThis).MutationObserver,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
});

const { OnboardingProvider } = await import("../src/lib/onboarding.tsx");
const { AuthProvider } = await import("../src/lib/auth.tsx");
const { TraktProvider } = await import("../src/lib/trakt/provider.tsx");
const { AnilistProvider } = await import("../src/lib/anilist/provider.tsx");
const { MalProvider } = await import("../src/lib/mal/provider.tsx");
const { SimklProvider } = await import("../src/lib/simkl/provider.tsx");
const { BpOnboarding, useBpOnboardingGate } =
  await import("../src/views/big-picture/bp-onboarding.tsx");
const { bpOnboardHandledKey } =
  await import("../src/views/big-picture/onboarding/bp-onboard-key.ts");
const { currentBpFocus } = await import("../src/views/big-picture/bp-focus-core.ts");
const { runBpBack } = await import("../src/views/big-picture/bp-back.ts");
const { loadEffective, readActiveSource, SHARED_KEY, PROFILES_KEY } =
  await import("../src/lib/settings/profile-store.ts");
const { getUiLanguage, setUiLanguage } = await import("../src/lib/i18n/index.ts");

const HOUR = { now: 21 };
mock.method(Date.prototype, "getHours", () => HOUR.now);

const root = () => document.querySelector<HTMLElement>("[data-bp-root]");
const page = () => document.querySelector<HTMLElement>("[data-bp-first-page]");
const focused = () => currentBpFocus(root());
const text = () => focused()?.textContent?.trim();
const saved = () => {
  const { profileId, linked } = readActiveSource();
  return loadEffective(profileId, linked);
};
type Dir = "left" | "right" | "up" | "down";
async function go(...dirs: Dir[]) {
  for (const dir of dirs) {
    await act(async () => void bpOnboardHandledKey(dir, false));
    await wait(10);
  }
}
async function ok() {
  await act(async () => focused()!.click());
  await settle();
}
async function back() {
  await act(async () => assert.equal(runBpBack(), true, "Back went to the page behind setup"));
  await settle();
}
const settle = () => wait(350);

function Setup() {
  const gate = useBpOnboardingGate(true);
  return (
    <div data-bp-root>
      <p data-open={String(gate.open)} />
      {gate.open && (
        <BpOnboarding
          resumeIndex={gate.resumeIndex}
          onSuspend={gate.suspend}
          onComplete={gate.complete}
        />
      )}
    </div>
  );
}
const open = () => document.querySelector("[data-open]")?.getAttribute("data-open");

async function start(settings: object = {}, more: Record<string, unknown> = {}) {
  localStorage.clear();
  setUiLanguage("en");
  localStorage.setItem(
    SHARED_KEY,
    JSON.stringify({ accountProvider: "stremio", profilePromptInterval: "never", ...settings }),
  );
  for (const [key, value] of Object.entries(more)) localStorage.setItem(key, JSON.stringify(value));
  const close = await mount(
    <TraktProvider>
      <AnilistProvider>
        <MalProvider>
          <SimklProvider>
            <AuthProvider>
              <OnboardingProvider>
                <Setup />
              </OnboardingProvider>
            </AuthProvider>
          </SimklProvider>
        </MalProvider>
      </AnilistProvider>
    </TraktProvider>,
  );
  // The page waits up to 1.2 s for its own letters.
  for (let n = 0; n < 40 && open() === "true" && !focused(); n++) await wait(50);
  await settle();
  return close;
}

for (const [hour, time] of [
  [6, "night"],
  [7, "day"],
  [18, "day"],
  [19, "night"],
] as const)
  test(`at ${hour} the TV's first page is the ${time} one`, async () => {
    HOUR.now = hour;
    const close = await start();
    try {
      assert.equal(page()?.dataset.time, time);
      assert.equal(page()?.dataset.bpFirstPage, "language");
      assert.match(page()!.textContent!, /Hello/);
      assert.equal(text(), "Continue in English");
      assert.equal(document.querySelector("canvas[data-water]"), null, "no live water on a stick");
    } finally {
      HOUR.now = 21;
      await close();
    }
  });

test("left and right change the language, it counts at once, and Just watch goes on", async () => {
  const close = await start();
  try {
    await go("right");
    await settle();
    assert.equal(getUiLanguage(), "es");
    assert.equal(saved().uiLanguage, "es");
    assert.match(page()!.textContent!, /Hola/);
    await ok();
    assert.equal(page()?.dataset.bpFirstPage, "watch");
    // No languages before somebody says they learn one.
    assert.equal(document.querySelector("[data-bp-first-names]"), null);
    await ok();
    assert.equal(page(), null);
    assert.ok(document.querySelector("[data-bp-onboard-frame]"), "the next step is there");
    assert.equal(saved().sublingTv.on, false);
    assert.equal(saved().preferredSubLangs[0], "Spanish");
  } finally {
    await close();
  }
});

test("someone learning a language picks it from the row that comes then", async () => {
  const close = await start();
  try {
    await ok();
    await go("right");
    await ok();
    assert.equal(page()?.dataset.bpFirstPage, "watch", "the first press only shows the languages");
    assert.equal(text(), "Continue with Japanese");
    await go("down", "right");
    assert.equal(text(), "Korean");
    await go("up");
    assert.equal(text(), "Continue with Korean");
    await ok();
    assert.equal(saved().sublingTv.on, true);
    assert.equal(saved().sublingTv.learning, "ko");
    // Back from the next step finds the same answer.
    await back();
    assert.equal(text(), "Continue with Korean");
  } finally {
    await close();
  }
});

test("a language learned with Subling that is not in the row stays when someone only goes on", async () => {
  const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");
  const was = { ...SUBLING_TV_DEFAULTS, on: true, learning: "ru" };
  const close = await start({ sublingTv: was });
  try {
    await ok();
    assert.equal(text(), "Continue with Russian");
    await ok();
    assert.equal(saved().sublingTv.learning, "ru");
    assert.equal(saved().sublingTv.on, true);
  } finally {
    await close();
  }
});

test("Back closes one thing at a time and never the app", async () => {
  const close = await start();
  try {
    await go("down", "down");
    assert.equal(text(), "All languages");
    await ok();
    assert.equal(document.querySelectorAll("[data-bp-first-list] button").length, 16);
    assert.match(text()!, /^English/);
    await back();
    assert.equal(document.querySelector("[data-bp-first-list]"), null);
    assert.equal(text(), "All languages");
    await ok();
    await go("right", "down");
    await ok();
    assert.equal(document.querySelector("[data-bp-first-list]"), null);
    assert.equal(getUiLanguage(), "it");
    await ok();
    assert.equal(page()?.dataset.bpFirstPage, "watch");
    await back();
    assert.equal(page()?.dataset.bpFirstPage, "language");
    assert.equal(getUiLanguage(), "it", "the language stays");
    await back();
    assert.ok(document.querySelector("[data-bp-first-page] ~ [data-bp-dialog]"), "it asks first");
    await back();
    assert.equal(document.querySelector("[data-bp-first-page] ~ [data-bp-dialog]"), null);
  } finally {
    await close();
  }
});

test("the arrow that goes on stays the same one while the page turns round for Arabic", async () => {
  const close = await start({ uiLanguage: "ru" });
  try {
    await act(async () => setUiLanguage("ru"));
    const seen: string[] = [];
    for (let n = 0; n < 3; n++) {
      await go("right");
      await settle();
      seen.push(getUiLanguage());
    }
    const from = ["en", "es", "fr", "de", "pt", "it", "pl", "tr", "ru", "ar", "hi", "ja"];
    const at = from.indexOf(seen[0]);
    assert.deepEqual(seen, from.slice(at, at + 3));
  } finally {
    await close();
  }
});

test("Skip setup asks, and not again keeps plain subtitles in Pier's own language", async () => {
  const close = await start();
  try {
    await go("right");
    await settle();
    await go("up");
    await ok();
    const never = [...document.querySelectorAll<HTMLElement>("[data-bp-dialog] [data-bp-chip]")].at(
      -1,
    )!;
    await act(async () => never.click());
    await settle();
    assert.equal(open(), "false");
    assert.equal(saved().preferredSubLangs[0], "Spanish");
    assert.equal(saved().sublingTv.on, false);
  } finally {
    await close();
  }
});

test("someone who set Pier up before never sees it again, and loses nothing", async () => {
  const settings = { uiLanguage: "en", preferredSubLangs: ["German"] };
  // What Pier 1.5 and older leave behind.
  const close = await start(settings, {
    "harbor.onboarding": { onboarded: true, nudges: { tmdb: true } },
  });
  try {
    assert.equal(open(), "false");
    assert.equal(page(), null);
    assert.deepEqual(saved().preferredSubLangs, ["German"]);
  } finally {
    await close();
  }
});

test("on a child's profile setup waits for a grown-up", async () => {
  const one = { avatar: null, color: "#7dd3fc", shareStremioWith: null, passwordHash: null };
  const kid = { age: 7, curfewMinutes: null, parentPinHash: null };
  const close = await start(
    {},
    {
      [PROFILES_KEY]: {
        profiles: [
          { ...one, id: "alex", name: "Alex", createdAt: 1, isPrimary: true, kid: null },
          { ...one, id: "sam", name: "Sam", createdAt: 2, isPrimary: false, kid },
        ],
        activeId: "sam",
      },
    },
  );
  try {
    assert.equal(now.activeProfile?.id ?? "sam", "sam");
    assert.equal(open(), "false");
    assert.equal(page(), null);
  } finally {
    await close();
  }
});

test("a TV switched off halfway opens on the page it was on", async () => {
  const close = await start({}, { "harbor.onboarding.bp": { step: "watch", at: 1 } });
  try {
    assert.equal(page()?.dataset.bpFirstPage, "watch");
    assert.equal(text(), "Just watch");
  } finally {
    await close();
  }
});
