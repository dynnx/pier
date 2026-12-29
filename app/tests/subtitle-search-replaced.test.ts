// BUG 475: "Searching" stayed on when the first subtitle search was replaced by another one.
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
const { SubtitleAutoloadRunCoordinator } = await import("../src/lib/subtitles/autoload-run.ts");
const rest = () => new Promise((done) => setTimeout(done, 20));

test("a search that another one replaced stops counting when it ends", async () => {
  const ends: (() => void)[] = [];
  const own: Record<string, any> = {
    "@/lib/subtitles/autoload-run": {
      SubtitleAutoloadRunCoordinator,
      subtitleAutoloadSelectionLeaseValid: () => false,
    },
  };
  const mocks = new Proxy(own, {
    has: () => true,
    get: (t, name: string) =>
      t[name] ??
      new Proxy(
        {},
        {
          get: (_, key) =>
            key === "fetchSubtitlesIntoPlayer"
              ? () =>
                  new Promise((done) =>
                    ends.push(() => done({ found: 0, added: 0, generated: [], selected: null })),
                  )
              : key === "isLivePlaybackSrc"
                ? () => false
              : key === "playbackSourceKey" || key === "capturePlaybackActor"
                ? () => "same"
                : key === "gatherSubtitleAddons"
                  ? async () => []
                  : key === "resolveVideoHash"
                    ? async () => ({})
                    : key === "learningLanguage"
                      ? (settings: any) => (settings.sublingEnabled ? "ja" : null)
                      : loose,
        },
      ),
  });
  const hook = hookHarness(
    "src/views/player/hooks/use-track-autoload.ts",
    "useTrackAutoload",
    mocks,
    { window: loose, document: loose, console: { info() {}, warn() {} } },
  );
  const src = { url: "/film.mkv", meta: { id: "tt1", type: "movie", name: "Film" } };
  const bridge = { current: loose };
  const show = (settings: object) =>
    hook.render({
      bridgeRef: bridge,
      bridgeReady: true,
      bridgeKey: 1,
      src,
      snap: {
        firstFrameReady: true,
        status: "playing",
        durationSec: 100,
        audioTracks: [],
        subtitleTracks: [],
      },
      engine: "html5",
      settings,
      authKey: null,
    });
  const learning = { sublingEnabled: false, subtitleLanguages: ["en"] };
  show(learning);
  await rest();
  show(learning);
  await rest();
  assert.equal(ends.length, 1, "the first search did not begin");
  assert.equal(show(learning).subtitleSearchActive, true);
  const other = { ...learning, sublingEnabled: true };
  show(other);
  await rest();
  show(other);
  await rest();
  assert.equal(ends.length, 2, "the change did not begin another search");
  for (const end of ends) end();
  await rest();
  assert.equal(show(other).subtitleSearchActive, false);
  hook.unmount();
});
