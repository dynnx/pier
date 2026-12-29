import assert from "node:assert/strict";
import test from "node:test";
import { dom, filmWithSubtitles, signIn, SUBTITLE } from "./_film-with-subtitles.ts";

// android-tv/formal/SignInCheck.kt does the same for subtitles that a film's own playlist names.
test("Google TV: a subtitle on another site is asked for without the film's sign-in", async () => {
  const player: { c: string; headers?: object }[] = [];
  const asked: { url: string }[] = [];
  Object.assign(dom.window, {
    HarborExo: { postMessage: (m: string) => player.push(JSON.parse(m)), onmessage: null },
    __TAURI_INTERNALS__: {
      invoke: async (command: string, { args }: { args: { url: string } }) => {
        if (command !== "harbor_fetch") return undefined;
        asked.push(args);
        return { status: 200, ok: true, body: btoa(SUBTITLE), contentType: "text/plain" };
      },
    },
  });
  await filmWithSubtitles(asked);
  assert.deepEqual(player.find((m) => m.c === "load")?.headers, signIn, "the film keeps it");
});
