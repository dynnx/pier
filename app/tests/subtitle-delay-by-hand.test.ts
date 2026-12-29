import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { hookHarness } from "./helpers/hook-harness.ts";

const prefs = await import("../src/lib/player-prefs.ts");
const { initialDelayForSelectedTrack } = await import("../src/lib/player/subtitle-delay-scope.ts");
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

/** A film that is gone on with; `delays` has what the player was told. */
function sitting(lastDelay: number) {
  const delays: number[] = [];
  const own: Record<string, any> = {
    "@/lib/player-prefs": prefs,
    "@/lib/player/subtitle-delay-scope": { initialDelayForSelectedTrack },
  };
  const last = { subDelaySec: lastDelay, subtitle: { external: true } };
  const mocks = new Proxy(own, {
    has: () => true,
    get: (t, name: string) =>
      t[name] ??
      new Proxy(
        {},
        {
          get: (_, key) =>
            key === "readActualPlaybackFor"
              ? () => last
              : key === "playbackSourceKey" || key === "capturePlaybackActor"
                ? () => "same"
                : key === "gatherSubtitleAddons"
                  ? () => new Promise(() => {})
                  : loose,
        },
      ),
  });
  const h = hookHarness("src/views/player/hooks/use-track-autoload.ts", "useTrackAutoload", mocks, {
    window: loose,
    document: loose,
  });
  const src = { url: "/film.mkv", meta: { id: "tt1", type: "movie", name: "Film" } };
  const bridge = new Proxy(
    { setSubDelay: (sec: number) => void delays.push(sec) },
    { get: (t: any, key) => t[key] ?? loose },
  );
  const settings = {};
  return {
    delays,
    select: (id: string | null) =>
      h.render({
        bridgeRef: { current: bridge },
        bridgeReady: true,
        bridgeKey: 1,
        src,
        snap: {
          firstFrameReady: true,
          status: "playing",
          durationSec: 100,
          audioTracks: [],
          subtitleTracks: id
            ? [{ id, kind: "subtitle", external: true, selected: true, label: id }]
            : [],
        },
        engine: "html5",
        settings,
        authKey: null,
      }),
  };
}
prefs.registerPlayerSubDelayTrackKindResolver(() => "external");

test("a delay set by hand stays when the subtitle is turned off and on or changed", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  prefs.writePlayerPrefs("tt1", { subDelaySec: 0 });
  t.mock.timers.tick(5000);
  const film = sitting(0);
  film.select("a");
  t.mock.timers.tick(5000);
  prefs.writePlayerPrefs("tt1", { subDelaySec: 1.5 });
  film.select(null);
  film.select("a");
  assert.equal(film.delays.at(-1), 1.5);
  film.select("b");
  assert.equal(film.delays.at(-1), 1.5);
});

test("without a change by hand the delay of the last sitting counts", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  prefs.writePlayerPrefs("tt1", { subDelaySec: 0.5 });
  t.mock.timers.tick(5000);
  const film = sitting(2);
  film.select("a");
  assert.equal(film.delays.at(-1), 2);
});
