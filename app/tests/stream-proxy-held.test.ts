import assert from "node:assert/strict";
import test, { mock } from "node:test";

const asked: { command: string; args?: Record<string, unknown> }[] = [];
let count = 0;
(globalThis as Record<string, unknown>).window = {
  setTimeout: (work: () => void, ms: number) => setTimeout(work, ms),
  clearTimeout: (id: NodeJS.Timeout) => clearTimeout(id),
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => true,
  __TAURI_INTERNALS__: {
    invoke: async (command: string, args?: Record<string, unknown>) => {
      asked.push({ command, args });
      if (command !== "proxy_register") return 0;
      count += 1;
      return { session_id: `s${count}`, url: `http://127.0.0.1:1/s/s${count}` };
    },
  },
};
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} } as never;
const proxy = await import("../src/lib/stream-proxy.ts");
const { runMaintenance } = await import("../src/lib/maintenance.ts");

async function inUse(): Promise<unknown> {
  asked.length = 0;
  runMaintenance();
  for (let i = 0; i < 100 && !asked.length; i++) await new Promise((done) => setImmediate(done));
  return asked[0]?.args?.inUse;
}

test("cleanup is told what a player has open, with its sound, until it is closed", async () => {
  const film = await proxy.proxyLink({
    url: "https://a.test/video.m3u8",
    audioUrl: "https://a.test/audio.m3u8",
  });
  assert.deepEqual(await inUse(), [], "only asked for, not opened");
  proxy.retainStreamProxy(film.sessionId);
  assert.deepEqual(await inUse(), ["s1", "s2"]);

  mock.timers.enable({ apis: ["setTimeout"] });
  proxy.releaseStreamProxy(film.sessionId);
  proxy.retainStreamProxy(film.sessionId);
  mock.timers.tick(5000);
  mock.timers.reset();
  assert.deepEqual(await inUse(), ["s1", "s2"], "opened again at once, as a new player does");

  proxy.releaseStreamProxy(film.sessionId);
  assert.deepEqual(await inUse(), []);
});

test("a relay taken away is not kept", async () => {
  const one = await proxy.registerStreamProxy("https://a.test/film.mkv");
  proxy.retainStreamProxy(one.sessionId);
  await proxy.unregisterStreamProxy(one.sessionId);
  assert.deepEqual(await inUse(), []);
});

test("a website's film is kept with its separate sound, each with headers of its own", async () => {
  const { sitePlayerSrc } = await import("../src/lib/video-sites/play.ts");
  const part = (url: string) => ({ url, headers: { "User-Agent": url }, kind: "file" });
  const src = await sitePlayerSrc(
    { id: "site", name: "Site" },
    { id: "one", name: "One", pictures: [], subtitles: [] } as never,
    { stream: part("https://a.test/picture"), sound: part("https://a.test/sound") } as never,
    new AbortController().signal,
  );
  proxy.retainStreamProxy(src.proxySessionId!);
  const kept = (await inUse()) as string[];
  assert.equal(kept.length, 2);
  await proxy.unregisterStreamProxy(src.proxySessionId!);
});
