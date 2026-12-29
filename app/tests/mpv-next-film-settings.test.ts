import assert from "node:assert/strict";
import test from "node:test";
import type { MpvOptions } from "../src/lib/player/mpv.ts";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";

const NAMES = ["speed", "audio-delay", "ab-loop-a", "ab-loop-b"];

/** What mpv, which keeps its settings, has when the last loadfile arrives. */
function atLoad(commands: { command: string; args: Record<string, unknown> }[]) {
  const last = commands.findLastIndex(
    ({ command, args }) =>
      command === "mpv_command" && (args.cmd as unknown[] | undefined)?.[0] === "loadfile",
  );
  assert.ok(last > 0, "the same mpv is used again");
  const now: Record<string, unknown> = {};
  for (const { command, args } of commands.slice(0, last))
    if (command === "mpv_set_property") now[String(args.name)] = args.value;
  return NAMES.map((name) => now[name]);
}

test("speed, A-B loop and audio delay of the last film end with it (BUG 423)", async () => {
  // The player inside the window, the default on Windows, keeps mpv for the next film.
  const h = mpvBridgeHarness(undefined, { embed: true } as MpvOptions);
  h.invokeWith(async (command) => (command === "mpv_release_media" ? true : ""));
  await h.bridge.load({ url: "first.mkv" });
  h.bridge.setRate(1.5);
  h.bridge.setAudioDelay(0.4);
  h.bridge.setAbLoop(10, 20);
  h.bridge.destroy();
  const next = h.nextBridge();
  await next.load({ url: "second.mkv" });
  assert.deepEqual(atLoad(h.commands), [1, 0, "no", "no"]);
});

test("the same player keeps its own when the stream is opened again", async () => {
  const h = mpvBridgeHarness();
  await h.bridge.load({ url: "film.mkv" });
  h.bridge.setRate(1.5);
  h.bridge.setAudioDelay(0.4);
  h.emit("audio-delay", 0.4);
  h.bridge.setAbLoop(10, 20);
  await h.bridge.load({ url: "film.mkv", startAtSec: 12 });
  assert.deepEqual(atLoad(h.commands), [1.5, 0.4, 10, 20]);
});

test("what somebody set in mpv.conf is not written over", async () => {
  const advancedOptions = "audio-delay=0.15\nspeed=1.1";
  const h = mpvBridgeHarness(undefined, { embed: true, advancedOptions } as MpvOptions);
  h.invokeWith(async (command) => (command === "mpv_release_media" ? true : ""));
  await h.bridge.load({ url: "first.mkv" });
  h.bridge.destroy();
  await h.nextBridge().load({ url: "second.mkv" });
  assert.deepEqual(atLoad(h.commands), [undefined, undefined, "no", "no"]);
});
