// Settings about the words at the top of the player hold in all three layouts of its controls.
import assert from "node:assert/strict";
import test from "node:test";
import {
  createElement,
  type FunctionComponent,
  type PropsWithChildren,
  type ReactElement,
  type ReactNode,
} from "react";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const PROVIDERS = [
  (await import("../src/lib/settings.tsx")).SettingsProvider,
  (await import("../src/lib/profiles.tsx")).ProfilesProvider,
  (await import("../src/lib/trakt/provider.tsx")).TraktProvider,
  (await import("../src/lib/anilist/provider.tsx")).AnilistProvider,
  (await import("../src/lib/mal/provider.tsx")).MalProvider,
  (await import("../src/lib/simkl/provider.tsx")).SimklProvider,
  (await import("../src/lib/auth.tsx")).AuthProvider,
  (await import("../src/lib/together/provider.tsx")).TogetherProvider,
  (await import("../src/lib/view.tsx")).ViewProvider,
];
const { Transport } = await import("../src/components/player/transport.tsx");
const { emptySnapshot } = await import("../src/lib/player/bridge.ts");

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const LOGO = "https://images.invalid/logo.png";
const nothing = () => {};

async function top(settings: Record<string, unknown>, storage: Record<string, unknown> = {}) {
  const props = new Proxy(
    {
      snap: {
        ...emptySnapshot,
        status: "playing",
        durationSec: 1200,
        videoWidth: 1920,
        videoHeight: 1080,
      },
      isLive: false,
      capabilities: {},
      visible: true,
      title: "The Letter",
      subtitle: "Made Up Show · S1 · E2",
      meta: { id: "tt1", type: "series", name: "Made Up Show", logo: LOGO },
      season: 1,
      episode: 2,
      quality: "1080p HDR10 Atmos",
      releaseName: "Made.Up.Show.S01E02",
      pipMode: false,
      volumeBoostMax: 100,
    } as Record<string, unknown>,
    {},
  );
  for (const name of "onBack onPlayPause onSeek onSeekStep onMute onVolume onAudio onSubtitle onSubDelay onRate onPiP onFullscreen onCast onToggleDraw onToggleHideOthers onClearDraw onScreenshot onPickAnother onPrevEp onNextEp".split(
    " ",
  ))
    props[name] = nothing;
  const page = PROVIDERS.reduceRight<ReactNode>(
    (inside, Provider) =>
      createElement(Provider as FunctionComponent<PropsWithChildren>, null, inside),
    createElement(Transport as never, props),
  );
  const out = await renderElement(page as ReactElement, {
    "harbor.settings": settings,
    ...storage,
  });
  await act(() => new Promise((done) => setTimeout(done, 30)));
  const words = document.body.textContent ?? "";
  const at = (text: string) =>
    [...document.querySelectorAll<HTMLElement>("[style*='font-size']")].find((el) =>
      (el.textContent ?? "").includes(text),
    )?.style.fontSize;
  const seen = {
    words,
    logo: !!document.querySelector(`img[src="${LOGO}"]`),
    size: at("The Letter"),
  };
  await out.unmount();
  return seen;
}

const chrome = await import("../src/lib/player-chrome.ts");
const { PROFILE_DB_KEY, readProfileDb } = await import("../src/lib/player-chrome-profiles.ts");
/** The saved player layouts, with this time format chosen. */
function withTime(timeFormat: string) {
  for (const theme of ["default", "stremio"] as const) {
    const now = chrome.readPlayerChromeConfig(theme);
    chrome.writePlayerChromeConfig(theme, {
      ...now,
      options: { ...now.options, timeFormat },
    } as never);
  }
  return { [PROFILE_DB_KEY]: readProfileDb() };
}

const LAYOUTS = [
  ["Studio", { theme: { preset: "studio" }, playerChromeTheme: "auto" }],
  ["Classic", { theme: { preset: "studio" }, playerChromeTheme: "default" }],
  ["Stremio", { theme: { preset: "studio" }, playerChromeTheme: "stremio" }],
] as const;

for (const [name, look] of LAYOUTS) {
  test(`${name}: the stream quality shows only when it is on`, async () => {
    assert.doesNotMatch((await top({ ...look, showQualityInfo: false })).words, /HDR10 Atmos/);
    assert.match((await top({ ...look, showQualityInfo: true })).words, /1080p HDR10 Atmos/);
  });
  test(`${name}: title artwork stands in for the name`, async () => {
    assert.equal((await top({ ...look, playerTitleLogo: false })).logo, false);
    assert.equal((await top({ ...look, playerTitleLogo: true })).logo, true);
  });
  test(`${name}: the show can come before the episode`, async () => {
    const order = (words: string) => words.indexOf("Made Up Show") < words.indexOf("The Letter");
    const first = await top({ ...look, playerTitleSeriesFirst: true });
    assert.ok(order(first.words), first.words);
    const second = await top({ ...look, playerTitleSeriesFirst: false });
    assert.notEqual(second.words, first.words);
  });
  test(`${name}: the size of the title follows the slider`, async () => {
    const one = parseInt((await top({ ...look, playerTitleScale: 1 })).size ?? "0", 10);
    const big = parseInt((await top({ ...look, playerTitleScale: 1.5 })).size ?? "0", 10);
    assert.ok(big > one && one > 0, `${one} ${big}`);
  });
}

// The classic bar leaves its clock out where the window has no size, as here.
for (const [name, look] of LAYOUTS.filter(([name]) => name !== "Classic"))
  test(`${name}: the clock shows what "Time format" says`, async () => {
    const clock = async (format: string) =>
      (await top(look, withTime(format))).words.replace("Made.Up.Show.S01E02", "");
    assert.match(await clock("start-end"), /0:00 ?\/ ?20:00/);
    assert.match(await clock("remaining"), /0:00 ?\/ ?-20:00/);
    assert.doesNotMatch(await clock("elapsed-only"), /20:00/);
  });
