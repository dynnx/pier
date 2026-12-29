import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// A <video> and hls.js, as far as the server's video uses them.
class FakeMedia extends EventTarget {
  nativeError: { code: number; message: string } | null = null;
  get error() {
    return this.nativeError;
  }
}
class FakeVideo extends FakeMedia {
  isConnected = true;
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  sources: string[] = [];
  set src(value: string) {
    this.sources.push(value);
    this.nativeError = null;
    this.currentTime = 0;
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
}
const page = Object.assign(new EventTarget(), { fetch: undefined as unknown });
for (const [name, value] of Object.entries({
  window: page,
  location: { href: "http://pier.test/", origin: "http://pier.test" },
  HTMLMediaElement: FakeMedia,
  document: { createElement: () => new FakeVideo() },
  self: { MediaSource: { isTypeSupported: () => false } },
}))
  Object.defineProperty(globalThis, name, { configurable: true, value });

/** The server: `up` false is a server that is starting again, and a start forgets what was open. */
const server = { up: true, kind: "hls", opened: [] as { force?: string }[], refuses: "" };
page.fetch = async (path: string, init: { body?: string }) => {
  if (!server.up) throw new TypeError("Failed to fetch");
  if (path !== "/api/media") return new Response("{}");
  if (server.refuses) return new Response(JSON.stringify({ error: server.refuses }), { status: 502 });
  server.opened.push(JSON.parse(init.body!));
  const id = `m${server.opened.length}`;
  return new Response(JSON.stringify({ id, kind: server.kind, src: `/media/${id}/x` }));
};

const { createServerVideo } = await import("../src/lib/server/video");
const library = {
  Events: { ERROR: "error", FRAG_BUFFERED: "buffered" },
  ErrorTypes: { NETWORK_ERROR: "network", MEDIA_ERROR: "media" },
};
const player = () => {
  const heard: Record<string, (event: string, data?: object) => void> = {};
  const hls = {
    media: {},
    config: { startPosition: -1 },
    sources: [] as string[],
    loads: 0,
    on: (name: string, job: (event: string, data?: object) => void) => void (heard[name] = job),
    loadSource: (url: string) => void hls.sources.push(url),
    startLoad: () => void (hls.loads += 1),
    recoverMediaError() {},
    fails: (code?: number) =>
      heard.error("error", { fatal: true, type: "network", response: code ? { code } : undefined }),
    buffers: () => heard.buffered("buffered"),
  };
  return hls;
};
mock.timers.enable({ apis: ["setTimeout"] });
const settled = async () => {
  for (let i = 0; i < 30; i++) await new Promise((done) => setImmediate(done));
};
const seconds = async (count: number) => {
  for (let i = 0; i < count; i++) {
    mock.timers.tick(1000);
    await settled();
  }
};
async function playing(kind: string, isLive = false) {
  server.kind = kind;
  const video = createServerVideo();
  const fake = video as unknown as FakeVideo;
  const errors: string[] = [];
  video.addEventListener("error", () => errors.push(video.error?.message ?? "none"));
  await video.viaServer({ url: "https://films.test/a", isLive } as never);
  const hls = player();
  if (kind !== "file") video.watch(hls as never, library as never);
  fake.duration = 5400;
  fake.currentTime = 1234;
  fake.paused = false;
  return { video, fake, hls, errors };
}

beforeEach(() => Object.assign(server, { up: true, opened: [], refuses: "" }));

test("after a restart of the server a film goes on where it was", async () => {
  const { fake, hls, errors } = await playing("hls");
  // Away for half a minute, then back, but it no longer knows this film.
  server.up = false;
  for (let i = 0; i < 30; i++) {
    if (i === 0 || hls.loads > 0) hls.fails();
    hls.loads = 0;
    await seconds(1);
  }
  assert.deepEqual(errors, [], "half a minute is not the end of the film");
  server.up = true;
  hls.fails(404);
  await settled();
  assert.equal(server.opened.length, 2);
  assert.deepEqual(hls.sources, ["/media/m2/x"]);
  assert.equal(hls.config.startPosition, 1234);
  assert.equal(fake.paused, false);
  assert.deepEqual(errors, []);
});

test("a paused film stays paused, and a live channel starts at now", async () => {
  const film = await playing("hls");
  film.fake.paused = true;
  film.hls.fails(404);
  await settled();
  assert.equal(film.fake.paused, true);
  assert.equal(film.hls.config.startPosition, 1234);
  const channel = await playing("playlist", true);
  for (let i = 0; i < 3; i++) {
    channel.hls.fails(404);
    await seconds(2);
  }
  assert.equal(channel.hls.sources.length, 1);
  assert.equal(channel.hls.config.startPosition, -1);
  assert.equal(channel.fake.paused, false);
});

test("a file that is played as it is goes on too, without an error on the screen", async () => {
  const { video, fake, errors } = await playing("file");
  server.up = false;
  fake.nativeError = { code: 2, message: "network" };
  fake.dispatchEvent(new Event("error"));
  assert.equal(video.error, null);
  await seconds(5);
  server.up = true;
  await seconds(10);
  assert.deepEqual(fake.sources, ["/media/m2/x"]);
  fake.dispatchEvent(new Event("loadedmetadata"));
  assert.equal(fake.currentTime, 1234);
  assert.equal(fake.paused, false);
  assert.deepEqual(errors, []);
});

test("a server that never comes back, or can't open it again, is an error", async () => {
  const away = await playing("file");
  server.up = false;
  away.fake.nativeError = { code: 2, message: "network" };
  away.fake.dispatchEvent(new Event("error"));
  await seconds(120);
  assert.equal(away.errors.length, 1);
  server.up = true;
  const refused = await playing("hls");
  server.refuses = "The video's server did not answer.";
  refused.hls.fails(404);
  await seconds(120);
  assert.deepEqual(refused.errors, ["The video's server did not answer."]);
});

test("a film that keeps getting lost is not opened for ever", async () => {
  const { hls, errors } = await playing("hls");
  for (let i = 0; i < 20 && !errors.length; i++) {
    hls.fails(404);
    await seconds(1);
  }
  assert.equal(errors.length, 1);
  assert.ok(server.opened.length <= 5, String(server.opened.length));
});

test("a file the browser can't read is an error at once", async () => {
  const { fake, errors } = await playing("file");
  fake.nativeError = { code: 3, message: "decode" };
  fake.dispatchEvent(new Event("error"));
  assert.deepEqual(errors, ["decode"]);
  assert.equal(server.opened.length, 1);
});

test("another film chosen while the server is away wins", async () => {
  const { video, fake } = await playing("file");
  server.up = false;
  fake.nativeError = { code: 2, message: "network" };
  fake.dispatchEvent(new Event("error"));
  await seconds(1);
  server.up = true;
  await video.viaServer({ url: "https://films.test/b" } as never);
  await seconds(60);
  assert.equal(server.opened.length, 2);
  assert.deepEqual(fake.sources, []);
});
