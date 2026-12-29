// When the subtitle search that runs by itself may start, and when it may put one on screen.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const loose: any = new Proxy(function () {}, {
  apply: () => loose,
  get: (_, key) =>
    key === Symbol.toPrimitive
      ? () => 0
      : key === Symbol.iterator
        ? [][Symbol.iterator].bind([])
        : key === "then"
          ? undefined
          : loose,
});
const real = {
  "@/lib/subtitles/autoload-run": await import("../src/lib/subtitles/autoload-run.ts"),
  "@/lib/subtitles/track-selection": await import("../src/lib/subtitles/track-selection.ts"),
  "@/lib/subtitles/language": await import("../src/lib/subtitles/language.ts"),
  "@/lib/player/track-preferences": await import("../src/lib/player/track-preferences.ts"),
  "@/lib/player/sub-format": await import("../src/lib/player/sub-format.ts"),
  "@/lib/player/live-src": await import("../src/lib/player/live-src.ts"),
} as Record<string, any>;
const rest = (ms = 20) => new Promise((done) => setTimeout(done, ms));

const embedded = (id: string, lang: string, selected = false) => ({
  id,
  lang,
  kind: "subtitle",
  codec: "subrip",
  selected,
});

function player(more: { settings?: object; src?: object; addons?: () => Promise<any[]>; prefs?: object } = {}) {
  const searches: any[] = [];
  const timers: (() => void)[] = [];
  const given: Record<string, any> = {
    fetchSubtitlesIntoPlayer: (params: any) => {
      return new Promise((done) =>
        searches.push({ ...params, end: () => done({ found: 0, added: 0, generated: [] }) }),
      );
    },
    playbackSourceKey: () => "same",
    capturePlaybackActor: () => "same",
    isPlaybackActorCurrent: () => true,
    readActualPlaybackFor: () => null,
    gatherSubtitleAddons: more.addons ?? (async () => []),
    canResolveVideoHash: () => false,
    learningLanguage: () => null,
    isLearning: () => false,
    sublingOn: () => false,
    useSublingLanguages: () => null,
    withSublingLanguages: (langs: string[]) => langs,
    readPlayerPrefs: () => more.prefs ?? null,
    readRememberedSub: () => null,
    rememberedSubAppliesToStream: () => false,
    buildStreamIds: () => ["tt1"],
    subtitleSearchImdbId: (id: string) => id,
    canStartSubtitleAutoload: ({ mediaReady }: any) => mediaReady,
    resolveAnimeSearchCoords: async () => null,
    useLocalSubtitleAutoload: () => ({ current: null }),
    streamHintsOf: () => ({}),
  };
  const mocks = new Proxy(
    {},
    {
      has: () => true,
      get: (_, file: string) =>
        real[file] ??
        new Proxy({}, { get: (_t, key) => (key in given ? given[key as string] : loose) }),
    },
  );
  const hook = hookHarness("src/views/player/hooks/use-track-autoload.ts", "useTrackAutoload", mocks, {
    window: loose,
    document: loose,
    console: { info() {}, warn() {} },
    setTimeout: (run: () => void) => timers.push(run),
    clearTimeout() {},
  });
  const src = {
    url: "/film.mkv",
    imdbId: "tt1",
    imdbIdVerified: true,
    meta: { id: "tt1", type: "movie", name: "Film" },
    ...more.src,
  };
  const settings = {
    preferredSubLangs: ["en", "de"],
    preferredLanguages: ["en"],
    preferredAudioLangs: [],
    trackBlockWords: [],
    ...more.settings,
  };
  const loaded = { url: src.url };
  const bridge = {
    current: new Proxy({} as any, {
      get: (_, key) =>
        key === "canAutoSelectSubtitle"
          ? () => true
          : key === "getLoadedMediaSource"
            ? () => ({ ...loaded })
            : () => undefined,
    }),
  };
  let playing: object = src;
  const next = (more: object) => (playing = { ...src, ...more });
  const show = (snap: object = {}) =>
    hook.render({
      bridgeRef: bridge,
      bridgeReady: true,
      bridgeKey: 1,
      src: playing,
      snap: {
        firstFrameReady: true,
        status: "playing",
        durationSec: 100,
        rate: 1,
        subText: "",
        audioTracks: [],
        subtitleTracks: [],
        ...snap,
      },
      engine: "html5",
      settings,
      authKey: null,
    });
  const begin = async (snap: object = {}) => {
    show(snap);
    await rest();
    const state = show(snap);
    await rest();
    return state;
  };
  return { searches, timers, next, show, begin, hook, loaded };
}

test("a film is looked up, a channel is not", async () => {
  const film = player();
  await film.begin();
  assert.equal(film.searches.length, 1);
  film.hook.unmount();
  const channel = player({
    src: { url: "http://tv.test/live/1.ts", isLive: true, meta: { id: "iptv:1", type: "tv", name: "News" } },
  });
  await channel.begin();
  assert.equal(channel.searches.length, 0);
  assert.equal(channel.show().subtitlePreflightSettled, true);
  channel.hook.unmount();
});

test("a slow add-on list holds nothing up", async () => {
  const film = player({ addons: () => new Promise(() => {}) });
  await film.begin();
  assert.equal(film.searches.length, 0);
  for (const run of film.timers) run();
  await film.begin();
  assert.equal(film.searches.length, 1);
  film.hook.unmount();
});

test("only signs are wanted when the sound is in one's own language", async () => {
  const audioTracks = [{ id: "a", kind: "audio", lang: "en", selected: true }];
  for (const [on, may] of [
    [true, false],
    [false, true],
  ]) {
    const film = player({ settings: { forcedSubsWhenNativeAudio: on } });
    await film.begin({ audioTracks });
    assert.equal(film.searches[0].shouldAutoSelect("en"), may);
    film.hook.unmount();
  }
});

test("the file's own subtitle stays, one in a later language gives way", async () => {
  const film = player();
  await film.begin({ subtitleTracks: [embedded("1", "en", true)] });
  assert.equal(film.searches[0].shouldAutoSelect("en"), false);
  film.hook.unmount();
  const german = player();
  await german.begin({ subtitleTracks: [embedded("1", "de", true)] });
  assert.equal(german.searches[0].shouldAutoSelect("de"), false);
  assert.equal(german.searches[0].shouldAutoSelect("en"), true);
  // Its first line was read: from here on it stays.
  german.show({ subtitleTracks: [embedded("1", "de", true)], subText: "Hallo" });
  assert.equal(german.searches[0].shouldAutoSelect("en"), false);
  german.hook.unmount();
});

test("one found late is shown when there was none", async () => {
  const film = player();
  await film.begin();
  film.show();
  assert.equal(film.searches[0].shouldAutoSelect("en"), true);
  film.hook.unmount();
});

test("subtitles that are off stay off", async () => {
  const film = player({ settings: { subtitlesOffByDefault: true } });
  await film.begin();
  assert.equal(film.searches[0].shouldAutoSelect("en"), false);
  film.hook.unmount();
});

test("the next episode is looked up when it is open, and an old line does not hold it back", async () => {
  const show = player();
  const old = { subtitleTracks: [embedded("1", "en", true)], subText: "the last episode" };
  await show.begin(old);
  show.next({ url: "/two.mkv" });
  await show.begin(old);
  assert.equal(show.searches.length, 1, "began before the new file was open");
  await show.begin({ firstFrameReady: false, durationSec: 0 });
  await show.begin({ subtitleTracks: [embedded("1", "de", true)] });
  assert.equal(show.searches.length, 2);
  assert.equal(show.searches[1].shouldAutoSelect("en"), true);
  show.hook.unmount();
});

test("add-ons that come late are asked after the search under way, not beside it", async () => {
  let give!: (addons: any[]) => void;
  const film = player({ addons: () => new Promise((done) => (give = done)) });
  await film.begin();
  for (const run of film.timers) run();
  await film.begin();
  give([{ transportUrl: "https://a.test/manifest.json", manifest: { name: "a" } }]);
  await rest();
  await film.begin();
  assert.equal(film.searches.length, 1);
  assert.equal(film.searches[0].isActive(), true);
  film.searches[0].end();
  await rest();
  await film.begin();
  assert.equal(film.searches.length, 2);
  assert.equal(film.searches[1].addons.length, 1);
  film.hook.unmount();
});

test("subtitles that are pictures stay too once they were watched for a while", async (t) => {
  const film = player();
  const track = { ...embedded("1", "de", true), codec: "hdmv_pgs_subtitle" };
  await film.begin({ subtitleTracks: [track] });
  assert.equal(film.searches[0].shouldAutoSelect("en"), true);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 60_000);
  assert.equal(film.searches[0].shouldAutoSelect("en"), false);
  film.hook.unmount();
});

test("the language chosen for this series is looked for first", async () => {
  const asked = async (prefs?: object) => {
    const film = player({ prefs });
    await film.begin();
    film.hook.unmount();
    return film.searches[0].langs;
  };
  assert.deepEqual(await asked(), ["en", "de"]);
  assert.deepEqual(await asked({ subLang: "de" }), ["de", "en"]);
  assert.deepEqual(await asked({ subLang: "fr" }), ["fr", "en", "de"]);
  // A track without a language, or an offer to translate, names nothing to look for.
  assert.deepEqual(await asked({ subLang: "und" }), ["en", "de"]);
  assert.deepEqual(await asked({ subLang: "Make Hindi" }), ["en", "de"]);
});

test("another source is looked up too when it was open before its address came", async () => {
  const film = player();
  await film.begin();
  film.loaded.url = "/other.mkv";
  film.show({ firstFrameReady: false, durationSec: 0 });
  film.show();
  film.next({ url: "/other.mkv" });
  await film.begin();
  assert.equal(film.searches.at(-1).src.url, "/other.mkv");
  assert.equal(film.searches.at(-1).isActive(), true);
  film.hook.unmount();
});

test("a film that is opened again gets its subtitles again", async () => {
  const film = player();
  const own = { subtitleTracks: [embedded("1", "de", true)], subText: "Hallo" };
  await film.begin(own);
  film.show({ firstFrameReady: false, durationSec: 0 });
  assert.equal(film.searches[0].isActive(), false);
  await film.begin();
  assert.equal(film.searches.length, 2);
  assert.equal(film.searches[1].shouldAutoSelect("en"), true);
  await film.begin();
  assert.equal(film.searches.length, 2);
  film.hook.unmount();
});
