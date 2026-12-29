import assert from "node:assert/strict";
import test from "node:test";
import { dom, filmWithSubtitles, signIn, SUBTITLE } from "./_film-with-subtitles.ts";
import { serverFetch } from "../src/lib/server/fetch.ts";

// server/test/site-headers.test.js does the same for subtitles that a film's own playlist names.
test("Pier Server: a subtitle on another site is asked for without the film's sign-in", async () => {
  const films: { headers?: object }[] = [];
  const asked: { url: string }[] = [];
  const own = async (path: unknown, init?: RequestInit) => {
    if (path === "/api/media") films.push(JSON.parse(String(init?.body)));
    return Response.json({ id: "m1", kind: "file", src: "/media/m1/file" });
  };
  const socket = {
    fetch: async (request: { url: string }) => {
      asked.push(request);
      return new Response(SUBTITLE);
    },
  };
  const send = serverFetch(own as typeof fetch, socket as never);
  globalThis.fetch = send;
  Object.assign(dom.window, { fetch: send, __HARBOR_SERVER__: { page: "p", version: "1", ffmpeg: true } });
  await filmWithSubtitles(asked);
  assert.deepEqual(films[0]?.headers, signIn, "the film keeps it");
});
