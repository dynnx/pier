import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { emptySnapshot } from "../src/lib/player/bridge.ts";

const { dispatchRemoteCommand, registerRemotePlayback } = await import(
  "../src/lib/remote/session.ts"
);

test("the subtitles button brings back the track chosen for this video", async () => {
  let on: string | null = "nl";
  let url = "https://a.test/1";
  const show = () =>
    registerRemotePlayback({
      bridge: { setSubtitleTrack: (id: string | null) => void (on = id) },
      snap: {
        ...emptySnapshot,
        subtitleTracks: ["en", "nl"].map((id) => ({ id, selected: id === on })),
      },
      src: { url, meta: { id: "tt1", type: "movie", name: "One" } },
      castDevice: null,
    } as any);
  const press = async () => {
    show();
    await dispatchRemoteCommand({ action: "toggleSubtitles" });
    show();
  };
  await press();
  assert.equal(on, null);
  await press();
  assert.equal(on, "nl");
  await press();
  url = "https://a.test/2";
  await press();
  assert.equal(on, "en", "another video starts with its first track");
  registerRemotePlayback(null);
});
