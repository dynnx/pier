import assert from "node:assert/strict";
import test from "node:test";
import type { Frame, PlayerSrc } from "../src/lib/view.tsx";
import {
  isSameEpisode, isLarge, nextPlay, openOverPage, pageMeta, pageUnder, placed, playInPage, playsInPage, startsByItself, takePlay, videoPlace,
} from "../src/lib/player/watch-place.ts";

const m = (id: string, type = "series") => ({ id, type, name: id }) as never;
const home = { kind: "home" } as Frame;
const page = (id: string, more = {}) => ({ kind: "meta", meta: m(id), ...more }) as Frame;
const src = (id: string, more: Partial<PlayerSrc> = {}) => ({ meta: m(id), url: "x", title: id, ...more }) as PlayerSrc;
const player = (s: PlayerSrc) => ({ kind: "player", src: s }) as Frame;
const around = { on: true, bigPicture: false, together: false, online: true };
const kinds = (s: Frame[]) => s.map((f) => (f.kind === "meta" ? f.meta.id : f.kind)).join(">");

test("a film, a series and an anime have a page that plays them", () => {
  for (const id of ["tt1", "tmdb:movie:5", "kitsu:7", "anilist:9"])
    assert.equal(playsInPage([home], m(id), around), true, id);
});

test("what has no such page keeps the full player", () => {
  for (const id of ["iptv:1", "sports:1", "yt:abc", "own-channel:1", "magnet:x"])
    assert.equal(playsInPage([home], m(id), around), false, id);
  for (const more of [{ isLive: true }, { isReplay: true }, { forAirPlay: true }, { sportsDocked: false }, { pipDocked: true }, { ownChannel: {} }, { match: {} }, { ownServer: {} }])
    assert.equal(playsInPage([home], m("tt1"), around, src("tt1", more as never)), false, JSON.stringify(more));
  for (const more of [{ on: false }, { bigPicture: true }, { together: true }, { online: false }])
    assert.equal(playsInPage([home], m("tt1"), { ...around, ...more }), false, JSON.stringify(more));
  assert.equal(playsInPage([home, { kind: "downloads" } as Frame], m("tt1"), around), false);
});

test("the next one after a full player stays there", () => {
  assert.equal(playsInPage([home, player(src("tt1"))], m("tt1"), around), false);
});

test("only what starts by itself goes to the page, a list stays a list", () => {
  assert.equal(startsByItself({ autoPlay: true }), true);
  assert.equal(startsByItself({ autoPlay: false }), false);
  assert.equal(startsByItself({ autoPlay: true, intent: "download" }), false);
  assert.equal(startsByItself(undefined), false);
});

test("Continue Watching opens the page of the title at that episode", () => {
  const stack = playInPage([home], { n: 1, meta: m("tt1"), episode: { season: 2, episode: 3 }, resume: true });
  assert.equal(kinds(stack), "home>tt1");
  const top = stack.at(-1) as Extract<Frame, { kind: "meta" }>;
  assert.deepEqual(top.episodeHint, { season: 2, episode: 3 });
  assert.equal(top.play?.resume, true);
});

test("an anime card opens the work the episode belongs to", () => {
  assert.equal(pageMeta(m("tt1"), { season: 2, episode: 1, kitsuStreamId: "kitsu:42:1" }).id, "kitsu:42");
  assert.equal(pageMeta(m("tt1"), { season: 2, episode: 1, sourceMetaId: "mal:3" }).id, "mal:3");
  assert.equal(pageMeta(m("tt1"), { season: 2, episode: 1 }).id, "tt1");
});

test("a page that is open already plays it, and no second one lies on it", () => {
  const stack = playInPage([home, page("kitsu:42"), player(src("tt1", { pageDocked: true }))], {
    n: 1, meta: m("tt1"), episode: { season: 1, episode: 2, kitsuStreamId: "kitsu:42:2" },
  });
  assert.equal(kinds(stack), "home>kitsu:42");
});

test("nothing is opened inside a page unless that was chosen, and a film never is", () => {
  const ep = { season: 1, episode: 2 };
  const episode = src("tt1", { pageDocked: true, episode: ep });
  assert.equal(placed(episode, false).pageDocked, false);
  assert.equal(placed(episode, true), episode);
  assert.equal(placed(src("tt1", { pageDocked: true }), true).pageDocked, false, "no episode");
  const film = { ...episode, meta: m("tt1", "movie") };
  assert.equal(placed(film, true).pageDocked, false);
  // Made large, or without a page under it: that stays what it is.
  for (const s of [src("tt1", { pageDocked: false, episode: ep }), src("iptv:1", { isLive: true })])
    assert.equal(placed(s, true), s);
});

test("only the word of the new choice counts", () => {
  assert.equal(videoPlace("page"), "page");
  for (const saved of [undefined, null, "", "fullscreen", "aside", true])
    assert.equal(videoPlace(saved), "fullscreen");
});

test("a link chosen from the list opens over the page of its title, and the list is gone", () => {
  const stack = openOverPage([home, page("tt1"), { kind: "picker", meta: m("tt1") } as Frame], src("tt1"));
  assert.equal(kinds(stack), "home>tt1>player");
  assert.equal((stack.at(-1) as { src: PlayerSrc }).src.pageDocked, false);
  // From a card on Home the page of the title is put under it, so going back shows it.
  assert.equal(kinds(openOverPage([home], src("tt1"))), "home>tt1>player");
});

test("the next episode stays over its page, another title over its own", () => {
  const large = player(src("tt1", { pageDocked: false }));
  const stack = openOverPage([home, page("tt1"), large, { kind: "picker", meta: m("tt1") } as Frame], src("tt1"));
  assert.equal(kinds(stack), "home>tt1>player");
  assert.equal(kinds(openOverPage([home, page("tt1"), large], src("tt2"))), "home>tt1>tt2>player");
});

test("the search for the next one keeps the page under the player", () => {
  const large = [home, page("tt1"), player(src("tt1", { pageDocked: false }))];
  assert.equal(isLarge(large), true);
  assert.equal(isLarge([home, page("tt1")]), false);
  assert.equal(isLarge([home, player(src("iptv:1"))]), false);
  assert.equal(kinds(pageUnder(large, m("tt1"))), "home>tt1>player");
});

test("going back to a page does not start it again", () => {
  const n = nextPlay();
  assert.equal(takePlay(n), true);
  assert.equal(takePlay(n), false);
  assert.equal(takePlay(nextPlay()), true);
});

test("an episode is found on the page however it is counted", () => {
  assert.ok(isSameEpisode({ season: 2, episode: 1, kitsuStreamId: "kitsu:4:1" }, { season: 1, episode: 1, kitsuStreamId: "kitsu:4:1" }));
  assert.ok(!isSameEpisode({ season: 1, episode: 1, kitsuStreamId: "kitsu:4:1" }, { season: 1, episode: 1, kitsuStreamId: "kitsu:5:1" }));
  assert.ok(isSameEpisode({ season: 1, episode: 14, imdbSeason: 2, imdbEpisode: 1 }, { season: 2, episode: 1, imdbSeason: 2, imdbEpisode: 1 }));
  assert.ok(!isSameEpisode({ season: 1, episode: 1 }, { season: 2, episode: 1 }));
  assert.ok(!isSameEpisode(undefined, undefined));
});
