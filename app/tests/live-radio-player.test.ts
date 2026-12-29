import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

// The real player on a made-up engine: what the app tells it, and what it says back.
const calls: { command: string; args: any }[] = [];
let refuse: string | null = null;
const callbacks = new Map<number, (event: unknown) => void>();
const handlers = new Map<string, number>();
let serial = 0;
let decks: object | null = null;
let engine: object | null = null;
let fetched: ((url: string) => Promise<unknown>) | null = null;
const win = globalThis as any;
win.window ??= win;
win.addEventListener ??= () => {};
win.removeEventListener ??= () => {};
win.dispatchEvent ??= (event: Event) => (sent.push(event.type), true);
win.document ??= { addEventListener() {}, hidden: false, documentElement: { dataset: {} } };
const sent: string[] = [];
win.dispatchEvent = (event: Event) => (sent.push(event.type), true);
win.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  transformCallback(callback: (event: unknown) => void) {
    callbacks.set(++serial, callback);
    return serial;
  },
  unregisterCallback() {},
  async invoke(command: string, args: any) {
    if (command === "plugin:event|listen") handlers.set(args.event, args.handler);
    else calls.push({ command, args });
    if (command === refuse) throw new Error("engine said no");
    if (command === "harbor_fetch" && fetched) return fetched(args.args.url);
    if (command === "music_deck_states") return decks;
    if (command === "music_engine_state") return engine;
    if (command === "music_db_init")
      return { queue: [], recents: [], likedTracks: [], likedIds: [] };
    return null;
  },
};
win.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
const people = (activeId: string) =>
  localStorage.setItem(
    "harbor.profiles.v1",
    JSON.stringify({
      activeId,
      profiles: [{ id: "p1", isPrimary: true }, { id: "kid", kid: { on: true } }, { id: "p2" }],
    }),
  );
people("p1");
mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });

const player = await import("../src/lib/music/player");
const { stationTrack } = await import("../src/lib/live-radio/stations");
const store = await import("../src/lib/live-radio/store");
const sleep = await import("../src/lib/sleep-timer-store");
const { playStation } = await import("../src/lib/live-radio/play");

const settle = async () => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};
const event = async (payload: object) => {
  callbacks.get(handlers.get("music://event")!)!({ event: "music://event", id: 1, payload });
  await settle();
};
const station = (n: number, tags = ["jazz"]) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  name: `Harbor FM ${n}`,
  url: `https://stream.example/${n}`,
  logo: "",
  country: "DE",
  language: "german",
  tags,
});
const said = (command: string) => calls.filter((call) => call.command === command);
const start = async (n: number) => {
  const done = playStation(station(n), "en");
  await settle();
  assert.equal(await done, null);
};
store.setCountsPlays(false);
beforeEach(() => {
  calls.length = 0;
  sent.length = 0;
  refuse = null;
  mock.timers.tick(60_000);
});

test("a station plays, is remembered once it is heard, and never becomes a song", async () => {
  await start(1);
  assert.equal(player.getMusicState().phase, "resolving");
  assert.deepEqual(store.recentStations(), []);
  await event({ event: "file-loaded" });
  assert.equal(player.getMusicState().phase, "playing");
  assert.equal(store.recentStations()[0].name, "Harbor FM 1");
  await event({ event: "property-change", name: "duration", data: 3600 });
  await event({ event: "property-change", name: "time-pos", data: 200 });
  assert.equal(player.getMusicState().duration, 0);
  assert.equal(said("music_add_recent").length, 0);
  assert.deepEqual(player.getMusicState().recents, []);
  assert.equal(said("music_source_candidates").length, 0);
});

test("one that stays silent is given up after twelve seconds, for good", async () => {
  await start(2);
  mock.timers.tick(11_000);
  assert.equal(player.getMusicState().phase, "resolving");
  mock.timers.tick(1_500);
  assert.equal(player.getMusicState().phase, "error");
  assert.equal(player.getMusicState().error, "radio.error.failed");
  assert.equal(said("music_engine_stop").length, 1);
  await event({ event: "file-loaded" });
  assert.equal(player.getMusicState().phase, "error", "too late");
  assert.ok(!sent.includes("harbor:music-playback-source-required"));
  assert.equal(said("music_source_candidates").length, 0);
});

test("one the engine refuses is said at once and tried once", async () => {
  refuse = "music_play_track";
  await start(3);
  assert.equal(player.getMusicState().error, "radio.error.failed");
  assert.equal(said("music_play_track").length, 1);
  refuse = null;
  await start(3);
  await event({ event: "end-file", reason: "error" });
  assert.equal(player.getMusicState().error, "radio.error.failed");
  assert.equal(said("music_play_track").length, 2);
});

test("one that breaks off comes back once, and says so the second time", async () => {
  await start(4);
  await event({ event: "file-loaded" });
  await event({ event: "end-file", reason: "eof" });
  assert.equal(said("music_play_track").length, 2);
  await event({ event: "file-loaded" });
  assert.equal(player.getMusicState().phase, "playing");
  mock.timers.tick(5_000);
  await event({ event: "end-file", reason: "eof" });
  assert.equal(said("music_play_track").length, 2);
  assert.equal(player.getMusicState().error, "radio.error.dropped");
});

test("pause lets go of the station, play asks for it live again", async () => {
  await start(5);
  await event({ event: "file-loaded" });
  player.toggleMusicPlayback();
  await settle();
  assert.equal(player.getMusicState().phase, "paused");
  assert.equal(said("music_engine_pause").length, 0);
  assert.equal(said("music_engine_stop").length, 1);
  await event({ event: "end-file", reason: "eof" });
  assert.equal(player.getMusicState().phase, "paused");
  player.toggleMusicPlayback();
  await settle();
  assert.equal(said("music_play_track").length, 2);
  await event({ event: "file-loaded" });
  assert.equal(player.getMusicState().phase, "playing");
  player.nextMusic();
  player.previousMusic();
  player.seekMusic(30);
  await settle();
  assert.equal(player.getMusicState().phase, "playing");
  assert.equal(said("music_engine_seek").length, 0);
});

test("the heart keeps the station, not a song", async () => {
  await start(6);
  await event({ event: "file-loaded" });
  player.toggleMusicLiked();
  assert.equal(store.favoriteStations()[0]?.name, "Harbor FM 6");
  assert.deepEqual(player.getMusicState().likedIds, []);
  assert.equal(said("music_set_liked").length, 0);
});

test("the sleep timer ends the station", async () => {
  await start(7);
  await event({ event: "file-loaded" });
  const ticks: (() => void)[] = [];
  const real = win.setInterval;
  win.setInterval = (fn: () => void) => ticks.push(fn);
  sleep.setSleepMode({ kind: "minutes", total: 15, firesAt: 0 });
  win.setInterval = real;
  mock.timers.tick(15 * 60_000 + 1);
  ticks.forEach((tick) => tick());
  await settle();
  assert.equal(player.getMusicState().phase, "paused");
  assert.equal(sleep.getSleepMode().kind, "off");
});

test("it stops when a child's profile opens, and a child gets no talk", async () => {
  await start(8);
  await event({ event: "file-loaded" });
  people("kid");
  player.resetMusicForProfile();
  await settle();
  assert.ok(said("music_engine_stop").length >= 1);
  assert.equal(player.getMusicState().current, null);
  calls.length = 0;
  assert.equal(await playStation(station(9, ["news"]), "en"), "child");
  await player.playMusic(stationTrack(station(9, ["news"]), ""));
  assert.equal(said("music_play_track").length, 0);
  people("p1");
});

const song = (n: number) => ({
  id: `song${n}`,
  connectorId: "local",
  playbackUrl: `/music/${n}.mp3`,
  title: `Song ${n}`,
  artist: "Harbor Band",
  artwork: "",
  durationSeconds: 200,
  durationLabel: "3:20",
});

test("a station whose address comes late doesn't cut off what was chosen meanwhile", async () => {
  let answer: (body: string) => void = () => {};
  const reply = (body: string) => ({ status: 200, url: "", finalUrl: "", headers: {}, body });
  fetched = async (url) =>
    url.endsWith("/json/servers")
      ? reply(JSON.stringify([{ name: "one1.api.radio-browser.info" }]))
      : new Promise((resolve) => (answer = (body) => resolve(reply(body))));
  for (const meanwhile of ["song", "profile"]) {
    const late = station(meanwhile === "song" ? 10 : 11);
    const done = playStation({ ...late, url: "" }, "en");
    await settle();
    if (meanwhile === "song") {
      await player.playMusic(song(1));
      await event({ event: "file-loaded" });
    } else {
      people("p2");
      player.resetMusicForProfile();
      await settle();
    }
    calls.length = 0;
    answer(
      JSON.stringify([
        { stationuuid: late.id, name: late.name, url: late.url, tags: "jazz", countrycode: "DE" },
      ]),
    );
    await settle();
    assert.equal(await done, null);
    assert.equal(said("music_play_track").length, 0, meanwhile);
  }
  assert.ok(!store.recentStations().length);
  fetched = null;
  people("p1");
  player.resetMusicForProfile();
  await settle();
});

test("a station that goes on into another profile is not in that person's list", async () => {
  await start(12);
  await event({ event: "file-loaded" });
  engine = {
    live: true,
    paused: false,
    deck: 0,
    trackId: `radio:${station(12).id}`,
    connectorId: "direct",
    positionSeconds: 5,
    durationSeconds: null,
  };
  people("p2");
  player.resetMusicForProfile();
  await settle();
  await settle();
  assert.equal(player.getMusicState().phase, "playing");
  engine = null;
  assert.deepEqual(store.recentStations(), []);
  people("p1");
  player.resetMusicForProfile();
  await settle();
});

test("on the second deck, which never says it has started, a station plays too", async () => {
  await player.playMusic(song(2));
  await event({ event: "file-loaded" });
  const deck = { live: true, paused: false, trackId: "song2", connectorId: "local" };
  decks = {
    primary: 1,
    decks: [{ live: false }, { deck: 1, ...deck, positionSeconds: 9, durationSeconds: 200 }],
  };
  const command = "harbor://music-command";
  const adopt = async (payload: object) => {
    callbacks.get(handlers.get(command)!)!({
      event: command,
      id: 1,
      payload: { kind: "adopt", nonce: "n", ...payload },
    });
    await settle();
  };
  await adopt({ deck: 1, track: song(2), ...deck, position: 9, duration: 200 });
  await start(13);
  mock.timers.tick(13_000);
  assert.equal(player.getMusicState().phase, "playing");
  await adopt({ deck: 0, track: null, trackId: null, live: false, paused: true, position: 0 });
});
