import assert from "node:assert/strict";
import test, { after } from "node:test";

// A Google TV, which the app tells from the native side and the browser's name.
const kept = Object.getOwnPropertyDescriptor(globalThis, "navigator");
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { userAgent: "Mozilla/5.0 (Linux; Android 14; onn) Android TV", language: "en-US" },
});
(globalThis as any).window = Object.assign(new EventTarget(), {
  __TAURI_INTERNALS__: {},
  __TAURI_OS_PLUGIN_INTERNALS__: { platform: "android" },
});
after(() => {
  delete (globalThis as any).window;
  if (kept) Object.defineProperty(globalThis, "navigator", kept);
});

const { isAndroidTv } = await import("../src/lib/platform.ts");
const { learningLanguage, setSublingLanguagesFrom, withSublingLanguages } =
  await import("../src/lib/subling/languages.ts");
const { trackPreferences, pickAutomaticSubtitle } =
  await import("../src/lib/player/track-preferences.ts");
const { SUBLING_TV_DEFAULTS } = await import("../src/lib/subling/tv/config.ts");

const settings = (on: boolean, inPlayer = true) =>
  ({
    preferredSubLangs: ["English"],
    preferredLanguages: ["English"],
    preferredAudioLangs: ["English"],
    trackBlockWords: [],
    sublingInPlayer: inPlayer,
    sublingTv: { ...SUBLING_TV_DEFAULTS, on, learning: "fr" },
    preferEmbeddedSubs: false,
    forcedSubsWhenNativeAudio: false,
  }) as never;
const film = { meta: { id: "tt1", type: "movie", genres: [] } } as never;
const track = (id: string, lang: string) =>
  ({ id, lang, label: id, codec: "subrip", selected: false }) as never;
const starts = (s: never) => {
  const { subLangs, allow } = trackPreferences(film, s, null);
  return pickAutomaticSubtitle([track("fr", "fre"), track("en", "eng")], track("a", "eng"), subLangs, s, allow)?.id;
};

test("with Subling off on the TV a film starts in the person's own language", () => {
  assert.equal(isAndroidTv(), true);
  // The pair arrived from another device.
  setSublingLanguagesFrom({ targetLang: "fr", nativeLang: "en" });
  assert.equal(learningLanguage(settings(false)), null);
  assert.deepEqual(withSublingLanguages(["English"], settings(false)), ["English"]);
  assert.equal(starts(settings(false)), "en");
});

test("with Subling on on the TV it starts in the language being learned", () => {
  setSublingLanguagesFrom({ targetLang: "fr", nativeLang: "en" });
  // The Mac's own switch says nothing here.
  for (const inPlayer of [true, false]) {
    assert.equal(learningLanguage(settings(true, inPlayer)), "fr");
    assert.equal(starts(settings(true, inPlayer)), "fr");
  }
});
