import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as safe from "../src/lib/discord/safe.ts";

function harness() {
  let now = 1_800_000_000_000;
  let seq = 0;
  const timers = new Map();
  const sent = [];
  const exports = {};
  const source = readFileSync(new URL("../src/lib/discord/presence.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  runInNewContext(outputText, {
    exports,
    Date: { now: () => now },
    window: {
      __TAURI_INTERNALS__: {},
      setTimeout(fn, ms) {
        timers.set(++seq, { fn, due: now + ms });
        return seq;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    },
    require(name) {
      if (name === "@tauri-apps/api/core")
        return { invoke: (cmd, args) => sent.push({ cmd, args }) };
      if (name === "@/lib/manga/title") return { stripColorTag: (x) => x };
      if (name === "./manga-cover")
        return { mangaDiscordCover: (x) => x, onMangaCoverResolved() {} };
      if (name === "./safe") return safe;
      throw Error(name);
    },
  });
  async function advance(ms = 800) {
    const end = now + ms;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
      if (!next || next[1].due > end) break;
      now = next[1].due;
      timers.delete(next[0]);
      next[1].fn();
    }
    now = end;
    await new Promise((resolve) => setImmediate(resolve));
  }
  const config = {
    enabled: true,
    hideTitle: false,
    showWhenPaused: true,
    showWhenBrowsing: true,
    showPoster: true,
    showTimestamp: true,
    showPartyJoin: true,
    showMusic: true,
    hideMusicWhenPaused: true,
  };
  const song = {
    title: "Blinding Lights",
    artist: "The Weeknd",
    paused: false,
    positionSec: 16,
    durationSec: 200,
    artwork: "https://i.scdn.co/image/album",
  };
  const manga = {
    mangaId: "berserk",
    title: "Berserk",
    chapter: "42",
    chapterLabel: "Chapter 42",
    page: 12,
    totalPages: 24,
    cover: "https://uploads.mangadex.org/covers/berserk.png",
  };
  return {
    api: exports,
    config,
    song,
    manga,
    advance,
    now: () => now / 1000,
    last: () => sent.filter((x) => x.cmd === "discord_set_presence").at(-1)?.args.p,
    lastCommand: () => sent.at(-1)?.cmd,
    sentCount: () => sent.length,
  };
}

test("page and chapter changes preserve music timestamps, even after 60 seconds", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setReadingPresence(h.manga);
  h.api.setMusicPresence(h.song);
  await h.advance();
  const { startTs, endTs } = h.last();
  assert.equal(h.last().details, "Berserk | Blinding Lights");
  await h.advance(60000);
  h.api.setReadingPresence({ ...h.manga, page: 13 });
  await h.advance();
  assert.equal(h.last().state, "Chapter 42, page 13/24 | The Weeknd");
  assert.equal(h.last().startTs, startTs);
  assert.equal(h.last().endTs, endTs);
  h.api.setReadingPresence({ ...h.manga, chapterLabel: "Chapter 43", page: 1 });
  await h.advance();
  assert.equal(h.last().startTs, startTs);
  h.api.setReadingPresence(null);
  await h.advance();
  assert.equal(h.last().details, "Blinding Lights");
  assert.equal(h.last().startTs, startTs);
});

test("paused music disappears after grace period; resume restores actual progress", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setReadingPresence(h.manga);
  h.api.setMusicPresence(h.song);
  await h.advance();
  h.api.setMusicPresence({ ...h.song, paused: true, positionSec: 40 });
  await h.advance();
  assert.equal(h.last().details, "Berserk | Blinding Lights");
  assert.match(h.last().state, /Paused/);
  assert.equal(h.last().startTs, undefined);
  h.api.setReadingPresence({ ...h.manga, page: 14 });
  await h.advance();
  await h.advance(2200);
  assert.equal(h.last().details, "Berserk");
  h.api.setMusicPresence({ ...h.song, positionSec: 40 });
  await h.advance();
  assert.equal(h.last().details, "Berserk | Blinding Lights");
  assert.ok(Math.abs(h.now() - h.last().startTs - 40) < 2);
  h.api.setMusicPresence({ ...h.song, positionSec: 95 });
  await h.advance();
  assert.ok(Math.abs(h.now() - h.last().startTs - 95) < 2);
});

test("hide paused off retains combined presence without running timestamps", async () => {
  const h = harness();
  h.api.configureDiscord({ ...h.config, hideMusicWhenPaused: false });
  h.api.setReadingPresence(h.manga);
  h.api.setMusicPresence({ ...h.song, paused: true });
  await h.advance(10000);
  h.api.setReadingPresence({ ...h.manga, page: 15 });
  await h.advance();
  assert.equal(h.last().details, "Berserk | Blinding Lights");
  assert.match(h.last().state, /page 15\/24 \| Paused/);
  assert.equal(h.last().startTs, undefined);
  assert.equal(h.last().endTs, undefined);
  h.api.configureDiscord({ ...h.config, hideMusicWhenPaused: false, showWhenPaused: false });
  await h.advance();
  assert.equal(h.last().details, "Berserk");
});

test("privacy and video / watch-party precedence remain intact", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setReadingPresence(h.manga);
  h.api.setMusicPresence(h.song);
  await h.advance();
  h.api.configureDiscord({ ...h.config, hideTitle: true });
  await h.advance();
  assert.equal(h.last().details, "Reading | Listening");
  assert.equal(h.last().posterUrl, undefined);
  h.api.configureDiscord({ ...h.config, showMusic: false });
  await h.advance();
  assert.equal(h.last().details, "Berserk");
  h.api.configureDiscord(h.config);
  h.api.setPlaybackPresence({ title: "Movie", paused: false, positionSec: 0, durationSec: 120 });
  await h.advance();
  assert.equal(h.last().details, "Movie");
  h.api.setPlaybackPresence(null);
  h.api.setPartyPresence({ id: "party", size: 2 });
  await h.advance();
  assert.match(h.last().details, /^Watch Party/);
});

test("private reader clears RPC immediately and prevents every fallback until exit", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setBrowsePresence({ details: "Browsing manga" });
  await h.advance();
  assert.equal(h.last().details, "Browsing manga");
  h.api.setReadingPresence(h.manga);
  await h.advance();
  assert.equal(h.last().details, "Berserk");
  h.api.setPrivateReaderPresence(true);
  await h.advance(0);
  assert.equal(h.lastCommand(), "discord_clear");
  const count = h.sentCount();
  h.api.setReadingPresence({ ...h.manga, page: 14 });
  h.api.setBrowsePresence({ details: "Browsing manga" });
  h.api.setMusicPresence(h.song);
  h.api.setPartyPresence({ id: "party", size: 2 });
  await h.advance(10000);
  assert.equal(h.sentCount(), count);
  h.api.setMusicPresence(null);
  h.api.setPartyPresence(null);
  h.api.setPrivateReaderPresence(false);
  await h.advance();
  assert.equal(h.last().details, "Browsing manga");
  h.api.setPrivateReaderPresence(true);
  await h.advance(0);
  assert.equal(h.lastCommand(), "discord_clear");
  h.api.setPrivateReaderPresence(false);
  h.api.setReadingPresence({ ...h.manga, page: 15 });
  await h.advance();
  assert.equal(h.last().details, "Berserk");
  assert.match(h.last().state, /page 15\/24/);
});

const film = {
  title: "The Example",
  metaId: "tt0000001",
  posterUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
  paused: false,
  positionSec: 0,
  durationSec: 120,
};

test("turning it off, or a child's profile, clears Discord at once and sends nothing more", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setPlaybackPresence(film);
  await h.advance();
  assert.equal(h.last().details, "The Example");
  h.api.configureDiscord({ ...h.config, enabled: false });
  await h.advance(0);
  assert.equal(h.lastCommand(), "discord_set_enabled");
  const count = h.sentCount();
  h.api.setPlaybackPresence({ ...film, title: "Another" });
  await h.advance(5000);
  assert.equal(h.sentCount(), count);
});

test("nothing for adults is shown, also with music on or in a watch party", async () => {
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setMusicPresence(h.song);
  h.api.setPartyPresence({ id: "party", size: 2 });
  h.api.setBrowsePresence({ details: "Browsing movies" });
  await h.advance();
  h.api.setPlaybackPresence({ ...film, adult: true });
  await h.advance();
  assert.equal(h.lastCommand(), "discord_clear");
  h.api.setPlaybackPresence(null);
  h.api.setPartyPresence(null);
  await h.advance();
  assert.equal(h.last().details, "Blinding Lights");
});

test("file names, links and keys never reach Discord", async () => {
  const key = "0123456789abcdef0123456789abcdef";
  for (const title of [
    "The.Example.2020.1080p.WEB-DL.mkv",
    "holiday at the lake.mp4",
    "https://box.invalid/file",
    "magnet:?xt=urn:btih:" + key,
    "C:\\Films\\Example",
    "/Users/someone/Example",
    key,
  ]) {
    const h = harness();
    h.api.configureDiscord(h.config);
    h.api.setPlaybackPresence({ ...film, title, subtitle: title });
    await h.advance();
    assert.equal(h.last().details, "Watching something", title);
    assert.ok(!JSON.stringify(h.last()).includes(title), title);
    h.api.setPlaybackPresence(null);
    h.api.setMusicPresence({ ...h.song, title, trackUrl: "https://example.org/?x=" + title });
    await h.advance();
    assert.ok(!JSON.stringify(h.last()).includes(JSON.stringify(title).slice(1, -1)), title);
    h.api.setMusicPresence(null);
    h.api.setBrowsePresence({ details: `Browsing ${title}`, largeText: title });
    await h.advance();
    assert.equal(h.last().details, "Browsing Pier", title);
    assert.equal(h.last().largeText, undefined, title);
  }
  const h = harness();
  h.api.configureDiscord(h.config);
  h.api.setPlaybackPresence({ ...film, title: "holiday at the lake", unnamed: true });
  await h.advance();
  assert.equal(h.last().details, "Watching something");
  assert.equal(h.last().largeText, "Watching something");
});

test("a picture's address never gives away a key or a server at home", async () => {
  for (const picture of [
    "https://api.ratingposterdb.com/t1-made-up-key/imdb/poster-default/tt0000001.jpg",
    "https://films.somebody.example/Items/1/Images/Primary",
    "https://image.tmdb.org/t/p/a.jpg?api_key=made-up",
    "https://name:word@image.tmdb.org/a.jpg",
    "http://192.168.1.4/a.jpg",
  ]) {
    const h = harness();
    h.api.configureDiscord(h.config);
    h.api.setPlaybackPresence({ ...film, posterUrl: picture, smallImageUrl: picture });
    await h.advance();
    assert.equal(
      h.last().posterUrl,
      "https://images.metahub.space/poster/medium/tt0000001/img",
      picture,
    );
    assert.equal(h.last().smallImageUrl, undefined, picture);
    h.api.setPlaybackPresence(null);
    h.api.setBrowsePresence({ details: "Browsing Example", largeImage: picture });
    await h.advance();
    assert.equal(h.last().posterUrl, undefined, picture);
  }
});

test("ordinary titles stay as they are", () => {
  for (const title of [
    "S.W.A.T.",
    "Marvel's Agents of S.H.I.E.L.D.",
    "R.I.P.D.",
    "Mr. Robot",
    "Fate/stay night",
    "9-1-1: Lone Star",
    "1917",
    "WALL·E",
    "Vol. 2 Chapter 10.5",
  ])
    assert.equal(safe.looksPrivate(title), false, title);
});
