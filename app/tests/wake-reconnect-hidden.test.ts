// BUG 471: a hidden tab's timers run once a minute, and each time the film was opened again.
import assert from "node:assert/strict";
import test from "node:test";
import { hookHarness } from "./helpers/hook-harness.ts";

test("a film in a hidden tab is opened again after sleep only", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  let tick = () => {};
  let loads = 0;
  const document = { hidden: false };
  const hook = hookHarness(
    "src/views/player/hooks/use-wake-reconnect.ts",
    "useWakeReconnect",
    {
      "@/lib/player/playback-clock": { getPlaybackPosition: () => 60 },
      "@/lib/player/local-url": { isLocalUrl: () => false },
      "@/lib/player/live-src": { isLivePlaybackSrc: () => false },
      "@/lib/own-servers/use-fresh-sign-in": {},
      "@/lib/tv-cast/guard": { tvCastLive: () => false },
    },
    {
      document,
      window: { setInterval: (run: () => void) => ((tick = run), 1), clearInterval() {} },
      console: { warn() {} },
    },
  );
  hook.render({
    bridgeRef: { current: { load: async () => void loads++ } },
    src: { url: "https://example.test/film" },
    snap: { status: "paused", durationSec: 100 },
  });
  const after = (seconds: number) => {
    t.mock.timers.tick(seconds * 1000);
    tick();
    return loads;
  };
  assert.equal(after(2), 0);
  document.hidden = true;
  for (let minute = 0; minute < 10; minute++) assert.equal(after(60), 0);
  document.hidden = false;
  assert.equal(after(45), 0, "the first look after it came back counts from the last hidden one");
  assert.equal(after(45), 1, "a computer that slept with the page open");
  document.hidden = true;
  after(2);
  assert.equal(after(600), 2, "and one that slept while it was hidden");
  hook.unmount();
});
