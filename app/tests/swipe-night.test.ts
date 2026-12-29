import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { closest, noMatch, startGame, turnOf, vote, type SwipeCard } from "../src/lib/swipe/deck";
import { Night, nightCard, type NightAllowed } from "../src/lib/swipe/night";
import { carried, carry, plainText } from "../src/lib/together/carry";
import { clearRooms, party, person, until } from "./helpers/simple-room";

const ALL: NightAllowed = { movies: true, shows: true, anime: true };
const card = (n: number, more: Partial<SwipeCard> = {}): SwipeCard => ({
  id: `tt000000${n}`,
  type: "movie",
  name: `Title ${n}`,
  poster: `https://image.tmdb.org/t/p/w500/${n}.jpg`,
  ...more,
});
const deck = (count: number) => Array.from({ length: count }, (_, n) => card(n));

type Client = Awaited<ReturnType<typeof party>>["people"][number];
const nights: Night[] = [];
afterEach(() => {
  for (const night of nights.splice(0)) night.stop();
  clearRooms();
});

/** Movie night on a real room client, wired the way the app does it. */
function play(client: Client) {
  const me = client
    .getSnapshot()
    .participants.find((p) => `id-${p.name}` === p.id && p.id === (client as any).clientId)!.id;
  const opened: string[] = [];
  const night: Night = new Night({
    me,
    send: (body) => client.sendDraw("night", "end", carry("night", body)),
    start: (one) => opened.push(one.id),
  });
  client.on((e) => {
    if (e.kind === "draw") {
      const got = carried(e.path);
      if (got?.kind === "night") night.receive(e.from, got.body);
    } else if (e.kind === "snapshot") {
      const s = e.snapshot;
      night.setRoom(s.room, s.state === "joined", s.participants, s.hostClientId);
    }
  });
  nights.push(night);
  return Object.assign(night, { opened, client });
}
const say = (night: Night, id: string, like: boolean) => night.answer(id, like);
const matched = (...all: Night[]) => all.map((n) => n.view().match?.id ?? null);

test("everyone in the room swipes the same titles, and the first one all like shows to all", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [a, b, c] = people.map(play);
  assert.equal(a.begin(deck(4), null, ALL), true);
  await until("the titles are everywhere", () => !!b.view().game && !!c.view().game);
  assert.deepEqual(b.view().game!.cards, a.view().game!.cards);
  assert.equal(b.view().playing, false, "nobody is pulled in");
  b.join(ALL);
  c.join(ALL);
  await until("all three play", () => [a, b, c].every((n) => n.view().players.length === 3));
  say(a, "tt0000000", true);
  say(b, "tt0000000", true);
  say(c, "tt0000000", false);
  say(b, "tt0000001", true);
  say(a, "tt0000001", true);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(matched(a, b, c), [null, null, null]);
  say(c, "tt0000001", true);
  await until("the match is on all three", () => matched(a, b, c).every((m) => m === "tt0000001"));
});

test("alone there is no match, and someone who comes late gets the same titles", async () => {
  const { code, people } = await party("Ana");
  const a = play(people[0]);
  a.begin(deck(3), null, ALL);
  for (const one of deck(3)) say(a, one.id, true);
  assert.deepEqual(matched(a), [null]);
  assert.equal(a.view().closest, null, "one person is no majority");
  const late = person("Ben");
  late.join(code);
  await until("in", () => late.getSnapshot().state === "joined");
  const b = play(late);
  await until("the late one has the titles", () => b.view().game?.cards.length === 3);
  b.join(ALL);
  say(b, "tt0000000", false);
  say(b, "tt0000001", true);
  await until("they match", () => matched(a, b).every((m) => m === "tt0000001"));
});

test("when the one everybody waits for leaves, the others match at once", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [a, b, c] = people.map(play);
  a.begin(deck(3), null, ALL);
  await until("dealt", () => !!b.view().game && !!c.view().game);
  b.join(ALL);
  c.join(ALL);
  await until("three", () => c.view().players.length === 3);
  say(b, "tt0000002", true);
  say(c, "tt0000002", true);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(matched(b, c), [null, null]);
  // It is the one who dealt the titles and hosts the room.
  a.client.leave();
  await until("the two match", () => matched(b, c).every((m) => m === "tt0000002"));
});

test("answers given without a connection count once it is back", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  a.begin(deck(3), null, ALL);
  await until("dealt", () => !!b.view().game);
  b.join(ALL);
  say(a, "tt0000001", true);
  await until("b is counted", () => a.view().players.length === 2);
  (b.client as any).ws.close();
  await until("offline", () => b.client.getSnapshot().state !== "joined");
  say(b, "tt0000001", true);
  assert.equal(b.view().match, null);
  await until(
    "match after coming back",
    () => matched(a, b).every((m) => m === "tt0000001"),
    9_000,
  );
});

test("two people deal at the same moment: everyone ends up with the same titles", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [a, b, c] = people.map(play);
  a.begin(deck(3), null, ALL);
  b.begin(deck(5), null, ALL);
  await until(
    "one game",
    () => !!c.view().game && new Set([a, b, c].map((n) => n.view().game?.id)).size === 1,
  );
  assert.equal(a.view().playing && b.view().playing, true);
  const ids = a.view().game!.cards.map((one) => one.id);
  assert.deepEqual(
    b.view().game!.cards.map((one) => one.id),
    ids,
  );
  say(a, ids[0], true);
  say(b, ids[0], true);
  await until("they match", () => matched(a, b).every((m) => m === ids[0]));
  // A new round after it takes over everywhere.
  b.begin(deck(2), null, ALL);
  await until("the next round", () => a.view().game?.cards.length === 2 && !a.view().match);
  assert.equal(a.view().playing, true);
});

test("two people press Play at once: the title opens on one Pier only, once", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  b.begin(deck(1), null, ALL);
  await until("dealt", () => !!a.view().game);
  a.join(ALL);
  say(a, "tt0000000", true);
  say(b, "tt0000000", true);
  await until("match", () => matched(a, b).every(Boolean));
  a.play("tt0000000");
  b.play("tt0000000");
  b.play("tt0000000");
  await until("b knows it is starting", () => b.view().starting);
  await new Promise((r) => setTimeout(r, 200));
  // Ana hosts the room, so it opens there and the room's own invite brings the others.
  assert.deepEqual([a.opened, b.opened], [["tt0000000"], []]);
});

test("an older Pier in the room is not waited for", async () => {
  const { people } = await party("Old", "Ben", "Cas");
  const [b, c] = people.slice(1).map(play);
  b.begin(deck(2), null, ALL);
  await until("dealt", () => !!c.view().game);
  c.join(ALL);
  say(b, "tt0000001", true);
  say(c, "tt0000001", true);
  await until("match", () => matched(b, c).every((m) => m === "tt0000001"));
  // The host of the room knows nothing of it, so one of the two opens it.
  c.play("tt0000001");
  await until("opened", () => b.opened.length === 1);
  const kinds = new Set(people[0].events.map((e: any) => e.kind));
  assert.deepEqual(
    [...kinds].sort(),
    ["draw", "snapshot"],
    "and it hears only drawings of no page",
  );
  assert.ok(
    people[0].events
      .filter((e: any) => e.kind === "draw")
      .every((e: any) => e.path.startsWith("pier1.") && e.x === undefined),
  );
});

test("no match: the closest titles, and one of them can be started", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [a, b, c] = people.map(play);
  a.begin(deck(3), null, ALL);
  await until("dealt", () => !!b.view().game && !!c.view().game);
  b.join(ALL);
  c.join(ALL);
  await until("three", () => [a, b, c].every((n) => n.view().players.length === 3));
  const answers = { tt0000000: [1, 0, 0], tt0000001: [1, 1, 0], tt0000002: [0, 0, 0] };
  for (const [id, likes] of Object.entries(answers))
    [a, b, c].forEach((n, i) => say(n, id, likes[i] === 1));
  await until("all see the closest", () => [a, b, c].every((n) => n.view().closest));
  assert.deepEqual(
    c.view().closest!.map((one) => one.id),
    ["tt0000001", "tt0000000"],
  );
  c.play("tt0000002");
  c.play("tt0000001");
  await until("the host opens it", () => a.opened[0] === "tt0000001");
});

test("a title one person's profile may not open is left out for everyone", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  a.begin([card(0), card(1, { type: "series" }), card(2, { anime: true }), card(3)], null, ALL);
  await until("dealt", () => !!b.view().game);
  b.join({ movies: true, shows: false, anime: false });
  await until("a skips them too", () => a.view().total === 2);
  say(a, "tt0000000", false);
  assert.equal(a.view().card?.id, "tt0000003");
  // A match called without knowing of it stays shut here.
  b.receive("id-Ana", { k: "match", n: 1, id: a.view().game!.id, card: 1 });
  assert.equal(b.view().shut, true);
  b.play("tt0000001");
  assert.deepEqual(b.opened, []);
});

test("titles for a child are checked again on every Pier", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  (b as any).hooks.tooOld = async (cards: SwipeCard[], age: number) =>
    new Set(age === 5 ? [cards[1].id] : []);
  a.begin(deck(3), 5, ALL);
  await until("dealt", () => b.view().game?.age === 5);
  b.join(ALL);
  await until("the wrong one is out for both", () => a.view().total === 2 && b.view().total === 2);
});

test("undo takes back the last answer, not after a match", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  a.begin(deck(2), null, ALL);
  await until("dealt", () => !!b.view().game);
  b.join(ALL);
  say(a, "tt0000000", true);
  a.undo();
  assert.equal(a.view().card?.id, "tt0000000");
  say(a, "tt0000000", true);
  say(b, "tt0000000", true);
  await until("match", () => matched(a, b).every(Boolean));
  a.undo();
  assert.equal(a.view().match?.id, "tt0000000");
});

test("closing it and leaving the room end it", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  a.begin(deck(2), null, ALL);
  await until("dealt", () => !!b.view().game);
  a.leave();
  await until("nothing left to join", () => b.view().game === null);
  a.begin(deck(2), null, ALL);
  await until("a second one", () => !!b.view().game);
  a.client.leave();
  assert.equal(a.view().game, null);
  await until("gone with its only player", () => b.view().game === null);
});

test("nothing odd from the room gets through", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  const game = { k: "game", n: 1, id: "abcdef", by: "id-Ben", age: null };
  const bad = [
    { ...game, cards: [] },
    { ...game, cards: Array.from({ length: 400 }, (_, n) => card(n)) },
    { ...game, cards: [card(1), card(1)] },
    { ...game, cards: [{ ...card(1), id: "javascript:alert(1)" }] },
    { ...game, cards: [{ ...card(1), type: "tv" }] },
    { ...game, cards: [{ ...card(1), name: "\u202E \u200B" }] },
    { ...game, n: 1e9, cards: deck(1) },
    { ...game, id: "../x", cards: deck(1) },
    { ...game, cards: "no" },
  ];
  for (const body of bad) a.receive("id-Ben", body as any);
  assert.equal(a.view().game, null);
  a.receive("id-Stranger", { ...game, cards: deck(1) } as any);
  assert.equal(a.view().game, null, "only from someone in the room");
  a.begin(deck(2), null, ALL);
  await until("dealt", () => !!b.view().game);
  const { n, id } = a.view().game!;
  for (const votes of ["1", "111", "9z", 5, null])
    a.receive("id-Ben", { k: "in", n, id, votes } as any);
  assert.equal(a.view().players.length, 1);
  for (const at of [9, -1, 0.5, "0"]) a.receive("id-Ben", { k: "match", n, id, card: at } as any);
  assert.equal(a.view().match, null);
});

test("no private address or id is sent along with a title", () => {
  const plex = "http://192.168.1.2:32400/photo?X-Plex-Token=secret";
  assert.equal(nightCard(card(1, { poster: plex }))!.poster.includes("secret"), false);
  assert.equal(nightCard(card(1, { id: "tmdb:movie:5", poster: plex })), null);
  assert.equal(nightCard(card(1, { id: "local:/Users/me/film.mkv" })), null);
  assert.equal(
    nightCard(card(1, { poster: "https://image.tmdb.org/a.jpg?k=1" }))!.poster,
    "https://image.tmdb.org/a.jpg",
  );
});

test("what is carried comes out the same, and rubbish comes out as nothing", () => {
  const body = { k: "in", text: "Ünï “q” 日本 🎬" };
  assert.deepEqual(carried(carry("notes", body)), { kind: "notes", body });
  for (const path of [
    "home",
    "",
    null,
    "pier1.",
    "pier1.night.",
    "pier1.other.e30",
    "pier1.night.%%%",
    "pier1.night.W10",
    `pier1.night.${"A".repeat(90_000)}`,
  ])
    assert.equal(carried(path), null);
  assert.equal(plainText("a\u202Eb\n\n c\u0000", 10), "ab c");
  assert.equal([...plainText("😀".repeat(50), 5)].length, 5);
  assert.ok(plainText(`e${"\u0301".repeat(200)}`, 100).length < 8);
});

test("on one screen up to six people take turns", () => {
  let game = startGame("g", deck(12), 3);
  const turns: number[] = [];
  while (!noMatch(game)) {
    const who = turnOf(game);
    if (turns.at(-1) !== who) turns.push(who);
    const one = game.cards.find((c) => !Object.hasOwn(game.votes[who], c.id))!;
    game = vote(game, who, one.id, one.id === "tt0000003" ? who < 2 : who === 0);
  }
  assert.deepEqual(turns, [0, 1, 2, 1, 0, 1, 2]);
  assert.equal(game.match, null);
  assert.equal(closest(game.cards, game.votes)[0].id, "tt0000003");
  assert.equal(closest(game.cards, [{}, {}]).length, 0);
});

test("closed while the connection was away: nobody waits for that person", async () => {
  const { people } = await party("Ana", "Ben", "Cas");
  const [a, b, c] = people.map(play);
  a.begin(deck(2), null, ALL);
  await until("dealt", () => !!b.view().game && !!c.view().game);
  b.join(ALL);
  c.join(ALL);
  await until("all play", () => [a, b, c].every((n) => n.view().players.length === 3));
  (c.client as any).ws.close();
  await until("offline", () => c.client.getSnapshot().state !== "joined");
  c.leave();
  await until("back", () => c.client.getSnapshot().state === "joined", 9_000);
  say(a, "tt0000001", true);
  say(b, "tt0000001", true);
  await until("the two match", () => matched(a, b).every((m) => m === "tt0000001"));
});

test("titles that were still loading don't replace a game that began meanwhile", async () => {
  const { people } = await party("Ana", "Ben");
  const [a, b] = people.map(play);
  const before = b.view().game?.id ?? null;
  a.begin(deck(4), null, ALL);
  say(a, "tt0000000", true);
  await until("dealt", () => !!b.view().game);
  assert.equal(b.begin(deck(3), null, ALL, before), true);
  assert.equal(b.view().game!.id, a.view().game!.id);
  assert.equal(b.view().playing, true);
  const now = b.view().game!.id;
  assert.equal(b.begin(deck(3), null, ALL, now), true, "a new round over the one that was there");
  assert.notEqual(b.view().game!.id, now);
});

test("one odd game number doesn't end movie night for the room", async () => {
  const { people } = await party("Ana", "Ben", "Eve");
  const [a, b] = people.slice(0, 2).map(play);
  const bad = {
    k: "game",
    n: 1_000_000,
    id: "000000",
    by: "",
    age: null,
    cards: deck(2).map(nightCard),
  };
  people[2].sendDraw("night", "end", carry("night", bad));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(b.view().game, null);
  a.begin(deck(3), null, ALL);
  await until("Ana's titles arrive", () => b.view().game?.id === a.view().game!.id);
});
