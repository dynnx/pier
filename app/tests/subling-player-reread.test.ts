import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

type Cue = { start: number; end: number; text: string };
type Sent = { t: string; list?: { text?: string }[] };
const file = "src/lib/subling/player-link.ts";
const code = ts.transpileModule(readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** The link over a film with one subtitle file, whose source answers with `read`. */
function play(read: () => Promise<Cue[]>) {
  const track = { id: "1", lang: "fr", label: "French", selected: false, url: "https://s/1.srt" };
  const mocks: Record<string, object> = {
    "@tauri-apps/api/core": { isTauri: () => false },
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 10 },
    "@/lib/player/sub-format": { isImageSubTrack: () => false },
    "@/lib/server/info": { harborServer: () => null },
    "@/lib/subtitles/extract": { resolveReadableUrl: async (url: string) => url },
    "@/lib/subtitles/parser": { fetchAndParse: read },
    "@/lib/subtitles/serialize": { toSrt: (cues: Cue[]) => cues.map((c) => c.text).join() + "\n" },
    "./live-subs": { LiveSubs: class { tick() {} close() {} } },
    "./player-tracks": {
      tracksForSubling: (list: object[]) => list,
      trackAddress: (t: { url: string }) => t.url,
      pictureRect: () => ({ x: 0, y: 0, w: 1, h: 1 }),
    },
  };
  const exported = {} as { SublingPlayerLink: new (...args: unknown[]) => Link };
  type Link = { handle(op: string, message: object): Promise<unknown>; close(): void };
  new Function("require", "exports", code)((name: string) => mocks[name] ?? {}, exported);
  const sent: Sent[] = [];
  const snap = {
    status: "playing",
    subtitleTracks: [track],
    audioTracks: [],
    durationSec: 100,
    subDelaySec: 0,
  };
  let mediaId = "m";
  let tell: (s: object) => void = () => {};
  const now = (more: object, media = mediaId) => {
    mediaId = media;
    tell({ ...snap, subtitleTracks: [{ ...track }], ...more });
  };
  const bridge = {
    subscribe: (listener: (s: object) => void) => {
      tell = listener;
      tell(snap);
      return () => {};
    },
  };
  const whole: string[] = [];
  const keep = (lang: string, srt: string) => whole.push(`${lang}: ${srt.trim()}`);
  const link = new exported.SublingPlayerLink(
    () => ({ __slMpv: { recv: (m: Sent) => sent.push(m) } }),
    () => ({ bridge, mediaId, title: "", source: { url: "https://v/1.mkv" }, read: keep }),
    () => ({ width: 1, height: 1 }),
    () => {},
    () => {},
  );
  const text = () =>
    sent
      .filter((m) => m.t === "tracks")
      .at(-1)
      ?.list?.[0].text?.trim();
  return { link, text, whole, now };
}

test("a subtitle that gave no lines at first is read again and sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const answers = [async () => [], () => Promise.reject(new Error("away"))];
  let reads = 0;
  const { link, text, whole } = play(
    () => answers[reads++]?.() ?? Promise.resolve([{ start: 1, end: 2, text: "Bonjour" }]),
  );
  // The subscription calls back before the link is told to start, so start it now.
  void link.handle("ready", {});
  await settle();
  assert.equal(text(), "");
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(text(), "Bonjour");
  assert.equal(reads, 3);
  assert.deepEqual(whole, ["fr: Bonjour"], "only the one with lines is counted");
  link.close();
});

test("the next episode is not counted with the subtitles of the one before", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const lines = ["un", "deux"];
  const { link, whole, now } = play(async () => [{ start: 1, end: 2, text: lines.shift()! }]);
  const later = async () => {
    for (let i = 0; i < 10; i++) {
      t.mock.timers.tick(1000);
      await settle();
    }
  };
  void link.handle("ready", {});
  await later();
  // It has its name, and the file of the one before is still open.
  now({}, "m2");
  await later();
  assert.deepEqual(whole, ["fr: un"]);
  now({ status: "loading", durationSec: 0 });
  now({ status: "playing", durationSec: 90 });
  await later();
  assert.deepEqual(whole, ["fr: un", "fr: deux"], "the same subtitle number, another file");
  link.close();
});

test("an empty subtitle is not asked for forever, and never after the player closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const run = async (closeAfter: number) => {
    let reads = 0;
    const { link } = play(async () => (reads++, []));
    void link.handle("ready", {});
    await settle();
    for (let i = 0; i < 300; i++) {
      if (i === closeAfter) link.close();
      t.mock.timers.tick(1000);
      await settle();
    }
    link.close();
    return reads;
  };
  assert.equal(await run(300), 4);
  assert.equal(await run(1), 1);
});

type Hear = (from: number, to: number) => Promise<object | null>;

/** What the sound check hears of a film at `url`, and how often the video was opened for it. */
async function listen(url: string, most: () => Promise<number | null>) {
  let opened = 0;
  let hear: Hear | undefined;
  const open = async (found: object[]) => (opened++, found);
  const mocks: Record<string, object> = {
    "@tauri-apps/api/core": { isTauri: () => true, invoke: async () => {} },
    "@/lib/iptv/xtream": { xtreamConnections: most },
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 10 },
    "@/lib/player/sub-format": { isImageSubTrack: () => false },
    "@/lib/server/info": { harborServer: () => null },
    "@/lib/subtitles/extract": { resolveReadableUrl: async (address: string) => address },
    "@/lib/subtitles/parser": { fetchAndParse: async () => [{ start: 1, end: 2, text: "Oui" }] },
    "@/lib/subtitles/serialize": { toSrt: () => "" },
    "./player-tracks": {
      baseLanguage: (lang?: string) => lang ?? "",
      tracksForSubling: (list: object[]) => list,
      trackAddress: (track: { url: string }) => track.url,
      pictureRect: () => ({ x: 0, y: 0, w: 1, h: 1 }),
    },
    "./live-subs": { LiveSubs: class { tick() {} close() {} } },
    "./sound-check": {
      SoundCheck: class {
        constructor(ports: { hear: Hear }) {
          hear = ports.hear;
        }
        tick() {}
        stop() {}
      },
    },
    "./sound-hear": {
      hearWords: () => open([{ text: "oui" }]),
      hearTalking: () => open([{ start: 1, end: 2 }]),
    },
  };
  const exported = {} as { SublingPlayerLink: new (...args: unknown[]) => Player };
  type Player = { handle(op: string, message: object): Promise<unknown>; close(): void };
  new Function("require", "exports", code)((name: string) => mocks[name] ?? {}, exported);
  const track = { id: "1", lang: "fr", label: "French", selected: true, url: "https://s/1.srt" };
  const snap = {
    status: "playing",
    subtitleTracks: [track],
    audioTracks: [{ id: "1", lang: "fr", selected: true }],
    durationSec: 100,
    subDelaySec: 0,
  };
  const bridge = {
    capabilities: () => ({ engine: "mpv" }),
    subscribe: (tell: (s: object) => void) => {
      tell(snap);
      return () => {};
    },
  };
  const link = new exported.SublingPlayerLink(
    () => ({ __slMpv: { recv: () => {} } }),
    () => ({ bridge, mediaId: "m", title: "", source: { url }, soundMatch: true }),
    () => ({ width: 1, height: 1 }),
    () => {},
    () => {},
  );
  void link.handle("ready", {});
  await settle();
  assert.ok(hear, "the sound check started");
  const heard = await hear(0, 10);
  link.close();
  return { heard, opened };
}

test("a video is not opened again for its sound when the account allows one stream", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const film = "https://tv.example/movie/user/word/1.mkv";
  const away = () => Promise.reject(new Error("away"));
  const none = { heard: null, opened: 0 };
  assert.deepEqual(await listen(film, async () => 1), none);
  assert.deepEqual(await listen(film, away), none, "a provider that can't be asked");
  const two = await listen(film, async () => 2);
  assert.ok(two.heard);
  assert.equal(two.opened, 1);
  // Not from such a provider: nobody counts how often it is opened.
  assert.ok((await listen("https://files.example/film.mkv", async () => null)).heard);
});

/** A channel in a tile of Multiview, beside `otherStreams` more of the same account. */
function tile(otherStreams?: number, most: () => Promise<number | null> = async () => 3) {
  const mocks: Record<string, object> = {
    "@tauri-apps/api/core": { isTauri: () => true, invoke: async () => {} },
    "@/lib/iptv/xtream": { xtreamConnections: most },
    "@/lib/player/playback-clock": { getPlaybackPosition: () => 10 },
    "@/lib/player/sub-format": { isImageSubTrack: () => false },
    "@/lib/server/info": { harborServer: () => null },
    "./live-subs": { LiveSubs: class { off = false; tick() {} close() {} } },
    "./player-tracks": {
      baseLanguage: (lang?: string) => lang ?? "",
      tracksForSubling: (list: object[]) => list,
      trackAddress: () => "",
      pictureRect: () => ({ x: 0, y: 0, w: 1, h: 1 }),
    },
  };
  type Tile = {
    startLive(): boolean;
    connections(): Promise<number | null>;
    handle(op: string, message: object): Promise<unknown>;
    close(): void;
  };
  const exported = {} as { SublingPlayerLink: new (...args: unknown[]) => Tile };
  new Function("require", "exports", code)((name: string) => mocks[name] ?? {}, exported);
  const snap = { status: "loading", subtitleTracks: [] as object[], audioTracks: [], durationSec: 0 };
  let tell: (s: object) => void = () => {};
  const bridge = {
    capabilities: () => ({ engine: "html5" }),
    subscribe: (listener: (s: object) => void) => {
      tell = listener;
      tell(snap);
      return () => {};
    },
  };
  const made: unknown[][] = [];
  const answer = { now: false };
  const make = (...args: unknown[]) => (made.push(args), answer.now);
  const link = new exported.SublingPlayerLink(
    () => ({ __slMpv: { recv: () => {} }, __slHarbor: { make, status: () => null } }),
    () => ({ bridge, mediaId: "m", title: "", source: { url: "https://tv/1" }, live: true, otherStreams, liveTv: { made: "ask", off: [] } }),
    () => ({ width: 1, height: 1 }),
    () => {},
    () => {},
  );
  return { link, made, answer, tell: (more: object) => tell({ ...snap, firstFrameReady: true, ...more }) };
}

test("Subling in a tile starts from the sound once the channel plays", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { link, made, answer, tell } = tile();
  void link.handle("ready", {});
  await settle();
  assert.equal(link.startLive(), false, "still loading");
  assert.equal(made.length, 0);
  tell({ status: "playing" });
  t.mock.timers.tick(1000);
  assert.equal(link.startLive(), false, "Subling isn't there yet");
  assert.equal(made.length, 1);
  answer.now = true;
  assert.equal(link.startLive(), true);
  tell({ status: "playing", subtitleTracks: [{ id: "0", selected: true }] });
  made.length = 0;
  assert.equal(link.startLive(), true, "the stream's own subtitles are read instead");
  assert.equal(made.length, 0);
  link.close();
});

test("the other tiles use connections of the account too", async () => {
  const left = async (others?: number, most?: () => Promise<number | null>) => {
    const { link } = tile(others, most);
    const answer = await link.connections();
    link.close();
    return answer;
  };
  assert.equal(await left(), 3);
  assert.equal(await left(1), 2);
  assert.equal(await left(3), 1, "never less than the one that plays");
  assert.equal(await left(3, async () => null), null);
  assert.equal(await left(3, () => Promise.reject(new Error("away"))), null);
});
