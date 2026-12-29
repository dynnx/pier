import assert from "node:assert/strict";
import test from "node:test";
import { clearLocalCw, listLocalCw, saveLocalCw } from "../src/lib/local-cw";
import { takenOffHere } from "../src/lib/tv-link/taken-off-here";
import { localToLibraryItem } from "../src/lib/continue-watching";
import { DEFAULT, NEW_INSTALL } from "../src/lib/settings/defaults";
import type { Settings } from "../src/lib/settings/types";
import { playlistIdentity, playlistKey } from "../src/lib/tv-link/playlist-key";
import {
  canonical,
  emptyBook,
  look,
  merge,
  one,
  readBook,
  readItems,
  syncAnswer,
  type Json,
  type SyncBook,
  type SyncHost,
  type SyncItems,
  type SyncLine,
} from "../src/lib/tv-link/sync";
import {
  channelKey,
  languageCode,
  syncLines,
  type SyncStores,
} from "../src/lib/tv-link/sync-lines";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

/** A store that holds a family of values, the way a list of teams does. */
function family(key: string, held: Record<string, Json> = {}) {
  const writes: Array<Record<string, Json>> = [];
  const line: SyncLine = {
    key,
    read: () => ({ ...held }),
    write: (changes) => {
      writes.push(changes);
      for (const [name, value] of Object.entries(changes))
        if (value === null) delete held[name];
        else held[name] = value;
    },
  };
  return { line, held, writes };
}

const host = (book: SyncBook, lines: SyncLine[], stremio = false): SyncHost => ({
  book,
  lines,
  stremio,
  save: () => {},
});

const reply = (given: ReturnType<typeof syncAnswer>) =>
  given.body as unknown as {
    items: SyncItems;
    want: string[];
    more: boolean;
    stremio: boolean;
  };

test("what was there before the first sync adds up, and nothing is lost", () => {
  const teams = family("team|", { "team|NHL|1": { name: "Here" } });
  const book = emptyBook();
  const given = syncAnswer(
    host(book, [teams.line]),
    { v: 1, items: { "team|NBA|2": { at: 1, v: { name: "There" } } } },
    NOW,
  );
  assert.equal(given.status, 200);
  assert.deepEqual(Object.keys(teams.held).sort(), ["team|NBA|2", "team|NHL|1"]);
  assert.deepEqual(reply(given).items, { "team|NHL|1": { at: 1, v: { name: "Here" } } });
});

test("the newest change wins, whichever side it comes from", () => {
  const teams = family("team|", { "team|A|1": 1 });
  const book = emptyBook();
  look(book, [teams.line], NOW);
  teams.held["team|A|1"] = 2;
  look(book, [teams.line], NOW + 10);
  assert.deepEqual(book.items["team|A|1"], { at: NOW + 10, v: 2 });

  merge(book, [teams.line], { "team|A|1": { at: NOW + 5, v: 3 } }, NOW + 20);
  assert.equal(teams.held["team|A|1"], 2, "older loses");
  merge(book, [teams.line], { "team|A|1": { at: NOW + 10, v: 3 } }, NOW + 20);
  assert.equal(teams.held["team|A|1"], 2, "the same moment keeps this side's own");
  merge(book, [teams.line], { "team|A|1": { at: NOW + 15, v: 3 } }, NOW + 20);
  assert.equal(teams.held["team|A|1"], 3);
  // Taking a value in is not a change made here.
  assert.equal(look(book, [teams.line], NOW + 30), false);
  assert.equal(book.items["team|A|1"].at, NOW + 15);
});

test("closed while a change is being put in place, a device doesn't tell it as its own", () => {
  const at = NOW + 50;
  for (const [offered, placed] of [
    [2, true],
    [null, true],
    [2, false],
    [null, false],
  ] as const) {
    const teams = family("team|", { "team|A|1": 1 });
    let disk = "";
    const save = (book: SyncBook) => void (disk = JSON.stringify(book));
    const book = emptyBook();
    look(book, [teams.line], NOW);
    const { line } = teams;
    const closing = {
      ...line,
      write: (changes: Record<string, Json>) => {
        if (placed) line.write(changes);
        throw new Error("closed");
      },
    };
    merge(book, [closing], { "team|A|1": { at, v: offered } }, NOW + 60, save);

    const again = readBook(disk);
    look(again, [line], NOW + 100);
    assert.equal(again.placing, undefined);
    assert.equal(again.items["team|A|1"].at, placed ? at : 1, "its own time, or not here yet");
    // The other device changed it once more before this one was opened again.
    merge(again, [line], { "team|A|1": { at: at + 1, v: 3 } }, NOW + 110, save);
    assert.equal(teams.held["team|A|1"], 3);
    const kept = readBook(disk);
    look(kept, [line], NOW + 120);
    assert.deepEqual(kept.items["team|A|1"], { at: at + 1, v: 3 });
  }
});

test("a change made here after such a closing is still this device's own", () => {
  const teams = family("team|", { "team|A|1": 1 });
  let disk = "";
  const book = emptyBook();
  look(book, [teams.line], NOW);
  merge(book, [teams.line], { "team|A|1": { at: NOW + 5, v: 2 } }, NOW + 10, (now) => {
    disk = JSON.stringify(now);
  });
  teams.held["team|A|1"] = 9;
  const again = readBook(disk);
  look(again, [teams.line], NOW + 20);
  assert.deepEqual(again.items["team|A|1"], { at: NOW + 20, v: 9 });
});

test("a key on its way to its store is not written into the book", () => {
  const held: Record<string, string> = { "vault|a": "old" };
  const line: SyncLine = {
    key: "vault|",
    read: () =>
      Object.fromEntries(Object.entries(held).map(([key, v]) => [key, `stamp${v.length}`])),
    load: (key) => held[key],
    write: (changes) => void Object.assign(held, changes),
  };
  const book = emptyBook();
  look(book, [line], NOW);
  const disk: string[] = [];
  merge(book, [line], { "vault|a": { at: NOW + 5, v: "made-up-key" } }, NOW + 10, (now) => {
    disk.push(JSON.stringify(now));
  });
  assert.equal(disk.length, 1);
  assert.ok(!disk[0].includes("made-up-key"));
  const again = readBook(disk[0]);
  look(again, [line], NOW + 20);
  assert.deepEqual(again.items["vault|a"], { at: NOW + 5, v: "" });
  assert.equal(look(again, [line], NOW + 30), false);
});

test("what is taken off stays off, and is forgotten after 90 days", () => {
  const teams = family("team|", { "team|A|1": 1 });
  const book = emptyBook();
  look(book, [teams.line], NOW);
  delete teams.held["team|A|1"];
  look(book, [teams.line], NOW + 10);
  assert.deepEqual(book.items["team|A|1"], { at: NOW + 10, v: null });

  const stale = syncAnswer(
    host(book, [teams.line]),
    { v: 1, items: { "team|A|1": { at: 1, v: 1 } } },
    NOW + 20,
  );
  assert.deepEqual(teams.held, {}, "an older copy does not bring it back");
  assert.deepEqual(reply(stale).items["team|A|1"], { at: NOW + 10, v: null });

  merge(book, [teams.line], {}, NOW + 89 * DAY);
  assert.ok(book.items["team|A|1"]);
  merge(book, [teams.line], {}, NOW + 91 * DAY);
  assert.equal(book.items["team|A|1"], undefined);
});

test("a removal from the phone reaches the store", () => {
  const teams = family("team|", { "team|A|1": 1 });
  const book = emptyBook();
  syncAnswer(
    host(book, [teams.line]),
    { v: 1, items: { "team|A|1": { at: NOW - 5, v: null } } },
    NOW,
  );
  assert.deepEqual(teams.held, {});
});

test("values nobody here understands are kept and passed on untouched", () => {
  const book = emptyBook();
  const value = { deep: [1, { a: null }], text: "é" };
  merge(book, [], { "later|thing": { at: 50, v: value } }, NOW);
  const given = reply(syncAnswer(host(book, []), { v: 1, items: {} }, NOW));
  assert.deepEqual(given.items["later|thing"], { at: 50, v: value });
  // A look never takes them for something removed here.
  assert.equal(look(book, [family("team|").line], NOW + 5) && !!book.items["later|thing"].v, true);

  // An update that does know the value takes up what was passed on.
  let shown: Json = "own";
  const line = one(
    "later|thing",
    "own",
    () => shown,
    (next) => void (shown = next),
  );
  look(book, [line], NOW + 10);
  assert.deepEqual(shown, value);
  assert.equal(book.items["later|thing"].at, 50);
});

test("a setting is only sent once it was changed, also back to how it started", () => {
  let on: Json = false;
  const line = one(
    "pref|x",
    false,
    () => on,
    (value) => void (on = value === true),
  );
  const book = emptyBook();
  look(book, [line], NOW);
  assert.deepEqual(book.items, {});
  on = true;
  look(book, [line], NOW + 1);
  on = false;
  look(book, [line], NOW + 2);
  assert.deepEqual(book.items["pref|x"], { at: NOW + 2, v: false });
});

test("a store that can't answer yet, or keeps a value its own way, is not a change", () => {
  let ready = false;
  const held: Record<string, Json> = { "live.fav|a|1": 1 };
  const loading: SyncLine = {
    key: "live.fav|",
    read: () => (ready ? held : null),
    write: () => {},
  };
  let mode: Json = "paged";
  const lossy = one(
    "mode",
    "paged",
    () => mode,
    (value) => void (mode = value === "strip" ? "long" : "paged"),
  );
  const book = emptyBook();
  look(book, [loading, lossy], NOW);
  assert.deepEqual(book.lines, ["mode"]);
  merge(book, [loading, lossy], { mode: { at: 9, v: "strip" } }, NOW);
  assert.equal(mode, "long");
  look(book, [loading, lossy], NOW + 5);
  assert.deepEqual(book.items.mode, { at: 9, v: "strip" });
  ready = true;
  look(book, [loading, lossy], NOW + 6);
  ready = false;
  look(book, [loading, lossy], NOW + 7);
  assert.equal(book.items["live.fav|a|1"].v, 1);
});

test("what could not be placed is offered again, and one broken store harms no other", () => {
  const channels = new Set<string>();
  const held: Record<string, Json> = {};
  const line: SyncLine = {
    key: "live.fav|",
    retry: true,
    read: () => ({ ...held }),
    write: (changes) => {
      for (const [key, value] of Object.entries(changes)) if (channels.has(key)) held[key] = value;
    },
  };
  const broken: SyncLine = {
    key: "bad|",
    read: () => ({}),
    write: () => {
      throw new Error("no room");
    },
  };
  const book = emptyBook();
  const warn = console.warn;
  console.warn = () => {};
  merge(book, [broken, line], { "bad|1": { at: 5, v: 1 }, "live.fav|a": { at: 5, v: 1 } }, NOW);
  console.warn = warn;
  assert.deepEqual(held, {});
  channels.add("live.fav|a");
  look(book, [line], NOW + 1);
  assert.deepEqual(held, { "live.fav|a": 1 });
  assert.equal(book.items["live.fav|a"].at, 5);
});

test("a time from a clock ahead stays as it was sent, and odd items are left out", () => {
  const items = readItems({
    ok: { at: NOW + DAY, v: 1 },
    "": { at: 1, v: 1 },
    ["k".repeat(301)]: { at: 1, v: 1 },
    "line\nbreak": { at: 1, v: 1 },
    bare: 4,
    late: { at: "1", v: 1 },
    negative: { at: -1, v: 1 },
    none: { at: 1 },
    huge: { at: 1, v: "x".repeat(65 * 1024) },
    endless: { at: 1e300, v: 1 },
  });
  assert.deepEqual(items, { ok: { at: NOW + DAY, v: 1 }, endless: { at: 2 ** 52, v: 1 } });
  assert.deepEqual(readBook("not json", NOW), emptyBook());
  assert.equal(canonical({ b: 1, a: [null, "x"] }), canonical({ a: [null, "x"], b: 1 }));
});

test("the request is checked, and the book never grows past 2,000 values", () => {
  const ask = (body: Record<string, unknown>) =>
    syncAnswer(host(emptyBook(), []), body, NOW).status;
  assert.equal(ask({ items: {} }), 400);
  assert.equal(ask({ v: 1 }), 400);
  assert.equal(ask({ v: 1, items: [] }), 400);
  const many = Object.fromEntries(
    Array.from({ length: 2001 }, (_, i) => [`k|${i}`, { at: 1, v: 1 }]),
  );
  assert.equal(ask({ v: 1, items: many }), 400);

  const book = emptyBook();
  const teams = family("team|", { "team|A|1": 1 });
  look(book, [teams.line], NOW);
  delete many["k|0"];
  merge(book, [teams.line], readItems(many), NOW);
  assert.equal(Object.keys(book.items).length, 2000);
  assert.ok(book.items["team|A|1"], "what is in use here stays");
});

test("two devices signed in to Stremio leave progress and the watchlist to it", () => {
  const watch = family("watch|", { "watch|tt1|tt1": 1 });
  const body = { v: 1, stremio: true, items: { "watch|tt2|tt2": { at: 5, v: 2 } } };
  const both = reply(syncAnswer(host(emptyBook(), [watch.line], true), body, NOW));
  assert.deepEqual(both.items, {});
  assert.equal(both.stremio, true);
  assert.deepEqual(Object.keys(watch.held), ["watch|tt1|tt1"]);
  const single = reply(syncAnswer(host(emptyBook(), [watch.line]), body, NOW));
  assert.deepEqual(Object.keys(single.items), ["watch|tt1|tt1"]);
  assert.ok(watch.held["watch|tt2|tt2"]);
});

test("a phone can ask for part of it, and names what it holds instead of sending it", () => {
  const teams = family("team|", { "team|A|1": 1, "team|A|2": 2 });
  const lists = family("list|", { "list|x": 1 });
  const book = emptyBook();
  const given = reply(
    syncAnswer(
      host(book, [teams.line, lists.line]),
      {
        v: 1,
        items: { "list|y": { at: 3, v: 1 } },
        only: ["team|"],
        have: { "team|A|1": 1, "team|A|3": 9, "theme.art|user:x": 9, "list|z": 9 },
      },
      NOW,
    ),
  );
  assert.deepEqual(Object.keys(given.items), ["team|A|2"]);
  assert.deepEqual(given.want, ["team|A|3"]);
  assert.equal(lists.held["list|y"], undefined);
});

test("large pictures travel one at a time and stay out of the book", () => {
  const art = new Map([
    ["theme.art|a", "A".repeat(300_000)],
    ["theme.art|b", "B".repeat(300_000)],
  ]);
  const line: SyncLine = {
    key: "theme.art|",
    read: () => Object.fromEntries([...art].map(([key, text]) => [key, text.slice(0, 4)])),
    load: (key) => art.get(key),
    write: (changes) => {
      for (const [key, value] of Object.entries(changes)) art.set(key, String(value));
    },
  };
  const book = emptyBook();
  const first = reply(syncAnswer(host(book, [line]), { v: 1, items: {} }, NOW));
  assert.deepEqual(Object.keys(first.items), ["theme.art|a"]);
  assert.equal(first.more, true);
  const next = reply(
    syncAnswer(host(book, [line]), { v: 1, items: {}, have: { "theme.art|a": 1 } }, NOW),
  );
  assert.deepEqual([Object.keys(next.items), next.more], [["theme.art|b"], false]);
  syncAnswer(
    host(book, [line]),
    { v: 1, items: { "theme.art|c": { at: 9, v: "C".repeat(400_000) } } },
    NOW,
  );
  assert.equal(art.get("theme.art|c")?.length, 400_000);
  assert.ok(JSON.stringify(book).length < 1000);
  // Without a place for pictures they are neither kept nor asked for.
  const bare = emptyBook();
  merge(bare, [], { "theme.art|c": { at: 9, v: "C" } }, NOW);
  assert.deepEqual(bare.items, {});
});

function stores() {
  // A new install, as a freshly paired device is.
  let settings = { ...DEFAULT, ...NEW_INSTALL } as Settings;
  let sports = { leagues: [], teams: [], home: {} } as ReturnType<SyncStores["sports"]>;
  let esports: ReturnType<SyncStores["esports"]> = [];
  let twitch: ReturnType<SyncStores["twitch"]> = [];
  let manga = { language: "", autoNext: true, modes: {}, directions: {} } as ReturnType<
    SyncStores["manga"]
  >;
  let groups: ReturnType<SyncStores["groups"]> = {};
  let lists: ReturnType<SyncStores["lists"]> = [];
  const favorites = new Map<
    string,
    ReturnType<SyncStores["favorites"]> extends Iterable<infer T> ? T : never
  >();
  let watchlist: ReturnType<SyncStores["watchlist"]> = [];
  let watching: ReturnType<SyncStores["watching"]> = [];
  const channels = new Map<string, ReturnType<SyncStores["channels"]>>();
  const known: Record<string, string> = { NHL: "hockey", PREM_RUGBY: "rugby", NBA: "basketball" };
  const self: SyncStores = {
    settings: () => settings,
    update: (patch) => void (settings = { ...settings, ...patch }),
    sports: () => sports,
    saveSports: (next) => void (sports = next),
    league: (key) => (known[key] ? { group: known[key] } : undefined),
    esports: () => esports,
    toggleEsports: (team) => {
      const rest = esports.filter((held) => held.name !== team.name);
      esports = rest.length < esports.length ? rest : [...esports, team];
    },
    twitch: () => twitch,
    toggleTwitch: (channel) => {
      const rest = twitch.filter((held) => held.login !== channel.login);
      twitch = rest.length < twitch.length ? rest : [...twitch, channel];
    },
    manga: () => manga,
    saveManga: (patch) => void (manga = { ...manga, ...patch }),
    playlists: () => new Map([["own-id", "feed"]]),
    channels: (id) => channels.get(id) ?? [],
    favorites: () => favorites.values(),
    toggleFavorite: (channel) => {
      if (!favorites.delete(channel.id))
        favorites.set(channel.id, { ...channel, sourceId: channel.id.split("::")[0] });
    },
    groups: () => groups,
    saveGroups: (id, next) => void (groups = { ...groups, [id]: next }),
    lists: () => lists,
    putList: (id, next) => {
      lists = lists.filter((list) => list.id !== id);
      if (next) lists.push({ id, createdAt: 0, updatedAt: 0, ...next });
    },
    watchlist: () => watchlist,
    setWatchlist: (entry, on) => {
      watchlist = watchlist.filter((held) => held.id !== entry.id);
      if (on) watchlist.push({ ...entry, type: entry.type as "movie", addedAt: 7 });
    },
    watching: () => watching,
    saveWatching: (entry) =>
      void (watching = [entry, ...watching.filter((held) => held.id !== entry.id)]),
    clearWatching: (id) => void (watching = watching.filter((held) => held.id !== id)),
    playing: () => null,
  };
  return { self, channels, favorites };
}

const team = { id: "5", name: "Blue Foxes", abbr: "BLU", logo: "https://img.example/fox.png" };

test("sports: teams, leagues, calendars, rows, esports and channels land in their stores", () => {
  const { self } = stores();
  const lines = syncLines(self);
  const book = emptyBook();
  syncAnswer(
    host(book, lines),
    {
      v: 1,
      items: {
        "team|NHL|5": { at: 1, v: { ...team, leagueKey: "NHL", group: "x" } },
        "team|MADEUP|6": { at: 1, v: { ...team, id: "6", leagueKey: "MADEUP", group: "x" } },
        "league|PREMRUGBY": { at: 1, v: { n: 1 } },
        "league|NHL": { at: 1, v: { n: 0 } },
        "league|MADEUP": { at: 1, v: { n: 2 } },
        "sports.chosen": { at: 1, v: true },
        "sports.calendar|skating": { at: 1, v: true },
        "sports.hidden|upcoming": { at: 1, v: true },
        "sports.only": { at: 1, v: true },
        "esports|lol|madeup": {
          at: 1,
          v: { game: "lol", id: "9", name: "Team Madeup", logo: "http://plain.example/x.png" },
        },
        "twitch|some_channel": { at: 1, v: { name: "Some Channel" } },
        "twitch|not a login": { at: 1, v: { name: "x" } },
      },
    },
    NOW,
  );
  assert.deepEqual(
    self.sports().teams.map((held) => [held.id, held.group]),
    [["5", "hockey"]],
  );
  assert.deepEqual(self.settings().sportsLeagues, [
    "NHL",
    "PREM_RUGBY",
    "FIGURE_SKATING",
    "SPEED_SKATING",
    "SHORT_TRACK",
  ]);
  assert.deepEqual(self.settings().sportsHiddenRows, ["coming"]);
  assert.equal(self.settings().sportsOnlyMyTeams, true);
  assert.deepEqual(self.esports(), [{ game: "lol", id: "9", name: "Team Madeup", logo: "" }]);
  assert.deepEqual(self.twitch(), [{ login: "some_channel", name: "Some Channel" }]);
  // Nothing of that is sent back as a change made here.
  look(book, lines, NOW + 1);
  assert.deepEqual(
    Object.values(book.items).filter((item) => item.at > 1),
    [],
  );
  // The league this app doesn't know still reaches the next phone.
  assert.deepEqual(book.items["league|MADEUP"], { at: 1, v: { n: 2 } });

  self.update({ sportsLeagues: self.settings().sportsLeagues.filter((key) => key !== "NHL") });
  look(book, lines, NOW + 2);
  assert.equal(book.items["league|NHL"].v, null);
  assert.equal(book.items["league|PREMRUGBY"].at, 1, "the others only moved up");
});

test("sports: the starter leagues are not sent as a choice", () => {
  const { self } = stores();
  const book = emptyBook();
  look(book, syncLines(self), NOW);
  assert.deepEqual(book.items, {});
});

test("live TV: favorites wait for their channels and match by stream, guide id or name", () => {
  const { self, channels, favorites } = stores();
  const lines = syncLines(self);
  const book = emptyBook();
  const item = (key: string, name: string) => ({ [key]: { at: 5, v: { name, n: 0 } } });
  syncAnswer(
    host(book, lines),
    {
      v: 1,
      items: {
        ...item("live.fav|feed|x:77", "One"),
        ...item("live.fav|feed|t:two.tv", "Two HD"),
        ...item("live.fav|other|x:1", "Elsewhere"),
        "live.group|feed|Kids|Fun": { at: 5, v: { hidden: true, pinned: false } },
      },
    },
    NOW,
  );
  assert.equal(favorites.size, 0);
  assert.deepEqual(self.groups()["own-id"], { hidden: ["Kids|Fun"], pinned: [] });
  const channel = (id: string, name: string, tvgId: string | null) => ({
    id,
    name,
    tvgId,
    logo: null,
    group: null,
    url: "u",
    catchupSource: null,
    durationSec: null,
    attrs: {},
  });
  channels.set("own-id", [
    channel("own-id::xt::77", "One", "one.tv"),
    channel("own-id::two.tv::1", "Two", "two.tv"),
    channel("own-id::two.tv::2", "Two HD", "two.tv"),
  ]);
  look(book, lines, NOW + 1);
  assert.deepEqual([...favorites.keys()].sort(), ["own-id::two.tv::2", "own-id::xt::77"]);
  // Taking a channel list away here is not taking its favorites off everywhere.
  const gone = syncLines({ ...self, playlists: () => new Map() });
  look(book, gone, NOW + 2);
  assert.ok(book.items["live.fav|feed|x:77"].v);
  assert.ok(book.items["live.group|feed|Kids|Fun"].v);
  assert.equal(channelKey(channel("a::b::1", " News ", null)), "n:news");
});

test("lists, watchlist, progress, manga and languages", () => {
  const { self } = stores();
  self.putList("AB-1", {
    name: "Mine",
    items: [{ id: "m1", type: "manga", name: "A Manga", addedAt: 0 }],
  });
  self.saveWatching({
    id: "tt7",
    type: "series",
    name: "A Show",
    poster: "https://rated.example/key123/poster.jpg",
    season: 1,
    episode: 2,
    positionMs: 60_000,
    durationMs: 600_000,
    t: 1000,
  });
  const lines = syncLines(self);
  const book = emptyBook();
  const given = reply(
    syncAnswer(
      host(book, lines),
      {
        v: 1,
        items: {
          "list|ab-1": {
            at: 9,
            v: { name: "Mine", items: [{ id: "tt1", type: "movie", name: "A Film", poster: "" }] },
          },
          "watchlist|tt2": { at: 9, v: { type: "series", name: "Another", poster: "" } },
          "watch|tt8|tt8:3:4": {
            at: 9,
            v: { type: "series", name: "Third", poster: "", position: 30, duration: 300 },
          },
          "watch|tt9|tt9": {
            at: 9,
            v: { type: "movie", name: "Wrong", poster: "", position: 500, duration: 300 },
          },
          "manga.layout|a:30": { at: 9, v: { mode: "strip", dir: "ltr" } },
          "pref|audioLanguages": { at: 9, v: ["ja", "en"] },
        },
      },
      NOW,
    ),
  );
  assert.deepEqual(
    self.lists().map((list) => [list.id, list.items.map((held) => held.id)]),
    [["AB-1", ["tt1", "m1"]]],
  );
  assert.deepEqual(
    self.watchlist().map((held) => held.id),
    ["tt2"],
  );
  const third = self.watching()[0];
  assert.deepEqual([third.id, third.season, third.episode, third.positionMs], ["tt8", 3, 4, 30000]);
  assert.equal(self.watching().length, 2);
  assert.deepEqual(self.manga().modes, { "a:30": "strip" });
  assert.deepEqual(self.settings().preferredAudioLangs, ["Japanese", "English"]);
  // The place kept here carries its own moment, and no address with a key in it.
  assert.deepEqual(given.items["watch|tt7|tt7:1:2"], {
    at: 1000,
    v: { type: "series", name: "A Show", poster: "", position: 60, duration: 600 },
  });
  assert.equal(languageCode("German"), "de");
});

test("synced progress keeps the time it was watched, and the newest place wins", () => {
  const { self } = stores();
  const entry = (id: string, t: number, episode: number) => ({
    id,
    type: "series" as const,
    name: id,
    season: 1,
    episode,
    positionMs: 60_000,
    durationMs: 600_000,
    t,
  });
  // Watched here at 5000, after the copy GitHub or a phone still holds.
  self.saveWatching(entry("tt5", 5000, 3));
  self.saveWatching(entry("tt4", 2000, 1));
  const lines = syncLines(self);
  const book = emptyBook();
  look(book, lines, NOW);
  const row = (name: string, position: number) => ({
    type: "series",
    name,
    poster: "",
    position,
    duration: 600,
  });
  merge(
    book,
    lines,
    {
      // Older than what this device has: must not win.
      "watch|tt5|tt5:1:1": { at: 3000, v: row("tt5", 500) },
      // New here: kept with the moment it was watched elsewhere, not "now".
      "watch|tt6|tt6:1:2": { at: 4000, v: row("tt6", 30) },
      // Taken off elsewhere before this device watched it.
      "watch|tt5|tt5:1:3": { at: 4500, v: null },
      // Newer progress elsewhere replaces the place here.
      "watch|tt4|tt4:1:2": { at: 6000, v: row("tt4", 90) },
    },
    NOW,
  );
  const byId = Object.fromEntries(self.watching().map((held) => [held.id, held]));
  assert.equal(byId.tt5.episode, 3, "the newer place here stays");
  assert.equal(byId.tt5.t, 5000);
  assert.equal(byId.tt6.t, 4000, "a synced card keeps its own watch time");
  assert.deepEqual([byId.tt4.episode, byId.tt4.t, byId.tt4.positionMs], [2, 6000, 90_000]);
  // Order follows watch times, not the moment the sync ran.
  const order = [...self.watching()].sort((a, b) => b.t - a.t).map((held) => held.id);
  assert.deepEqual(order, ["tt4", "tt5", "tt6"]);

  // Nothing bounces back: later looks find no change to send on.
  const before = JSON.stringify(book.items);
  look(book, lines, NOW + 60_000);
  look(book, lines, NOW + 120_000);
  assert.equal(JSON.stringify(book.items), before);
});

test("two devices with different places settle instead of trading them", () => {
  const a = stores().self;
  const b = stores().self;
  const card = (t: number, position: number) => ({
    id: "tt1",
    type: "movie" as const,
    name: "Film",
    positionMs: position * 1000,
    durationMs: 6_000_000,
    t,
  });
  a.saveWatching(card(1000, 100));
  b.saveWatching(card(2000, 900));
  const linesA = syncLines(a);
  const linesB = syncLines(b);
  const bookA = emptyBook();
  const bookB = emptyBook();
  // GitHub in the middle: each round both look, then take what the other has.
  for (let round = 0; round < 4; round++) {
    const now = NOW + round * 60_000;
    look(bookA, linesA, now);
    look(bookB, linesB, now);
    merge(bookA, linesA, structuredClone(bookB.items), now);
    merge(bookB, linesB, structuredClone(bookA.items), now);
  }
  for (const self of [a, b]) {
    const [held] = self.watching();
    assert.deepEqual([held.positionMs, held.t], [900_000, 2000], "the later watch wins on both");
  }
  const settled = JSON.stringify([bookA.items, bookB.items]);
  look(bookA, linesA, NOW + 600_000);
  look(bookB, linesB, NOW + 600_000);
  assert.equal(JSON.stringify([bookA.items, bookB.items]), settled);
});

test("a channel list is known by host and user name, never by its login", async () => {
  const xtream = playlistIdentity({
    id: "1",
    name: "a",
    url: "",
    kind: "xtream",
    xtream: { server: "http://TV.example:8080/", username: "sam", password: "pw" },
  });
  const address = "http://tv.example:8080/get.php?username=sam&password=pw&type=m3u";
  assert.equal(xtream, "tv.example:8080\nsam");
  assert.equal(playlistIdentity({ id: "2", name: "b", url: address }), xtream);
  assert.equal(
    playlistIdentity({ id: "3", name: "c", url: "https://lists.example/us.m3u?token=s" }),
    "lists.example\n/us.m3u",
  );
  assert.equal(playlistIdentity({ id: "4", name: "d", url: "file:///x.m3u" }), null);
  // Harbor on the iPhone and Apple TV must arrive at the same key.
  assert.equal(await playlistKey(xtream!), "5ab00b62d59ee90338cb2bc2");
});

test("the Apple apps' setting lines read and write the web's own settings", () => {
  const { self } = stores();
  const lines = syncLines(self);
  const line = (key: string) => lines.find((l) => l.key === key)!;
  assert.deepEqual(
    line("pref|maxQuality").read(),
    { "pref|maxQuality": "" },
    "any reads as the start",
  );
  line("pref|maxQuality").write({ "pref|maxQuality": "1080" });
  assert.equal(self.settings().streamMaxQuality, "1080p");
  assert.deepEqual(line("pref|maxQuality").read(), { "pref|maxQuality": "1080" });
  line("pref|maxQuality").write({ "pref|maxQuality": "nonsense" });
  assert.equal(self.settings().streamMaxQuality, "1080p", "an unknown limit changes nothing");
  self.update({ streamMinQuality: "480p" });
  assert.equal(line("pref|minQuality").read(), null, "480p stays on this device");
  line("pref|holdSpeed").write({ "pref|holdSpeed": 3 });
  assert.equal(self.settings().holdSpeedRate, 3);
  line("pref|holdSpeed").write({ "pref|holdSpeed": 9 });
  assert.equal(self.settings().holdSpeedRate, 3, "out of range is ignored");
  line("pref|hideCinema").write({ "pref|hideCinema": false });
  assert.equal(self.settings().streamHideCinema, false);
  line("pref|keepSameSource").write({ "pref|keepSameSource": null });
  assert.equal(self.settings().seasonSourceLock, true, "null goes back to the start");
  line("sports.hideScores").write({ "sports.hideScores": true });
  assert.equal(self.settings().sportsHideScores, true);
  line("manga.pref|dataSaver").write({ "manga.pref|dataSaver": true });
  assert.equal(self.manga().dataSaver, true);
});

test("a change made here holds against a phone whose clock runs ahead", () => {
  const AHEAD = 3_600_000;
  const phone = { ...family("pref|"), book: emptyBook() };
  const mac = { ...family("pref|"), book: emptyBook() };
  const meet = (now: number) => {
    look(phone.book, [phone.line], now + AHEAD);
    const body = { v: 1, items: structuredClone(phone.book.items) };
    const given = reply(syncAnswer(host(mac.book, [mac.line]), body, now));
    merge(phone.book, [phone.line], given.items, now + AHEAD);
  };
  meet(NOW);
  phone.held["pref|a"] = "phone";
  meet(NOW + 1000);
  assert.equal(mac.held["pref|a"], "phone");
  mac.held["pref|a"] = "mac";
  meet(NOW + 60_000);
  meet(NOW + 61_000);
  assert.equal(mac.held["pref|a"], "mac");
  assert.equal(phone.held["pref|a"], "mac");
});

test("a phone's fast clock is not asked again for what it gave, and stores get no future time", () => {
  const AHEAD = 3_600_000;
  const book = emptyBook();
  const { line } = family("pref|");
  const times: number[] = [];
  const watched: SyncLine = {
    ...line,
    write: (changes, at) => {
      times.push(...Object.values(at ?? {}));
      line.write(changes, at);
    },
  };
  const items = { "pref|a": { at: NOW + AHEAD, v: "phone" } };
  syncAnswer(host(book, [watched]), { v: 1, items }, NOW);
  assert.deepEqual(times, [NOW]);
  // The book goes to disk and back between two exchanges.
  const again = readBook(JSON.stringify(book), NOW + 1000);
  const have = { "pref|a": NOW + AHEAD };
  const given = reply(syncAnswer(host(again, [watched]), { v: 1, items: {}, have }, NOW + 1000));
  assert.deepEqual(given.want, []);
  assert.deepEqual(given.items, {});
});

test("a choice made here after one from a clock that is days ahead stays", () => {
  let book = emptyBook();
  const { line, held } = family("pref|");
  const wild = { "pref|a": { at: NOW + 3 * DAY, v: "phone" } };
  syncAnswer(host(book, [line]), { v: 1, items: wild }, NOW);
  assert.equal(held["pref|a"], "phone");
  held["pref|a"] = "mac";
  // The phone still holds its old choice, and offers it again at every exchange.
  for (let round = 1; round <= 3; round++) {
    book = readBook(JSON.stringify(book), NOW + round * 1000);
    const back = reply(syncAnswer(host(book, [line]), { v: 1, items: wild }, NOW + round * 1000));
    assert.equal(held["pref|a"], "mac");
    assert.equal(back.items["pref|a"].v, "mac");
    assert.equal(back.items["pref|a"].at, NOW + 3 * DAY + 1);
  }
});

test("a place pushed out by newer ones is not taken off elsewhere, one removed here is", (t) => {
  const kept = new Map<string, string>();
  const storage: Storage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, String(value)),
    removeItem: (key) => void kept.delete(key),
    clear: () => kept.clear(),
    key: (index) => [...kept.keys()][index] ?? null,
    get length() {
      return kept.size;
    },
  };
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const { self } = stores();
  self.watching = () => listLocalCw();
  self.saveWatching = (entry) => saveLocalCw(entry);
  self.clearWatching = (id) => clearLocalCw(id);
  self.takenOff = takenOffHere(() => "");
  const watch = (n: number, episode = 1, from = 1000) =>
    self.saveWatching({
      id: `tt${n}`,
      type: "series",
      name: `Show ${n}`,
      season: 1,
      episode,
      positionMs: 60_000,
      durationMs: 600_000,
      t: from + n * 10 + episode,
    });
  const lines = syncLines(self);
  const book = emptyBook();
  for (let n = 1; n <= 60; n++) watch(n);
  look(book, lines, NOW);
  watch(61);
  assert.ok(!self.watching().some((held) => held.id === "tt1"), "the oldest made room");
  look(book, lines, NOW + 10);
  assert.notEqual(book.items["watch|tt1|tt1:1:1"].v, null);
  assert.ok(book.items["watch|tt61|tt61:1:1"]);

  // The next episode still takes the place of the one before it.
  watch(61, 2);
  look(book, lines, NOW + 20);
  assert.equal(book.items["watch|tt61|tt61:1:1"].v, null);
  assert.ok(book.items["watch|tt61|tt61:1:2"].v);

  self.clearWatching("tt30");
  look(book, lines, NOW + 30);
  assert.equal(book.items["watch|tt30|tt30:1:1"].v, null);

  // Full again before the next look: one taken off, another started.
  watch(62);
  look(book, lines, NOW + 40);
  self.clearWatching("tt31");
  watch(63);
  assert.equal(self.watching().length, 60);
  look(book, lines, NOW + 50);
  assert.equal(
    book.items["watch|tt31|tt31:1:1"].v,
    null,
    "the list was full, but this was a choice",
  );

  // Started again and then pushed out: the old choice no longer counts.
  watch(31, 1, NOW + 60);
  look(book, lines, NOW + 1000);
  for (let n = 64; n <= 123; n++) watch(n, 1, NOW + 1000);
  assert.ok(!self.watching().some((held) => held.id === "tt31"));
  look(book, lines, NOW + 5000);
  assert.notEqual(book.items["watch|tt31|tt31:1:1"].v, null);
});

test("the next episode, ready to start, comes from a phone and goes to one", () => {
  const { self } = stores();
  const place = (id: string, t: number, episode: number, positionMs: number) => ({
    id,
    type: "series" as const,
    name: id,
    season: 1,
    episode,
    positionMs,
    durationMs: 600_000,
    t,
  });
  self.saveWatching(place("tt1", 1000, 1, 590_000));
  self.saveWatching(place("tt2", 9000, 2, 300_000));
  self.saveWatching(place("tt4", 7000, 3, 0));
  const lines = syncLines(self);
  const book = emptyBook();
  look(book, lines, NOW);
  assert.deepEqual(book.items["watch|tt4|tt4:1:3"].v, {
    type: "series",
    name: "tt4",
    poster: "",
    position: 0,
    duration: 0,
    next: true,
  });
  const next = { type: "series", name: "Show", poster: "", position: 0, duration: 0, next: true };
  merge(
    book,
    lines,
    {
      "watch|tt1|tt1:1:1": { at: 5000, v: null },
      "watch|tt1|tt1:1:2": { at: 5000, v: next },
      // The phone was here before the place kept on this device.
      "watch|tt2|tt2:1:2": { at: 8000, v: next },
      "watch|kitsu:9|kitsu:9:4": { at: 5000, v: next },
      // A row without a length that does not say it is the next episode is still a broken one.
      "watch|tt3|tt3:1:1": { at: 5000, v: { ...next, next: false } },
      // A film has no next episode.
      "watch|tt5|tt5": { at: 5000, v: { ...next, type: "movie" } },
    },
    NOW,
  );
  const byId = Object.fromEntries(self.watching().map((held) => [held.id, held]));
  assert.deepEqual(Object.keys(byId).sort(), ["kitsu:9", "tt1", "tt2", "tt4"]);
  const { episode, videoId, positionMs, durationMs, t } = byId.tt1;
  assert.deepEqual([episode, videoId, positionMs, durationMs, t], [2, "tt1:1:2", 0, 0, 5000]);
  assert.deepEqual([byId["kitsu:9"].season, byId["kitsu:9"].episode], [1, 4]);
  assert.equal(byId.tt2.positionMs, 300_000, "a newer real place stays");
  const card = localToLibraryItem(byId.tt1);
  assert.deepEqual([card.upNext, card.state?.flaggedWatched], [true, 0]);
  // Nothing bounces back.
  const before = JSON.stringify(book.items);
  look(book, lines, NOW + 60_000);
  assert.equal(JSON.stringify(book.items), before);
});

test("an update that starts sending next episodes does not make old rows look new", () => {
  const { self } = stores();
  self.saveWatching({
    id: "tt1",
    type: "series",
    name: "Show",
    season: 1,
    episode: 2,
    positionMs: 0,
    durationMs: 600_000,
    t: 1000,
  });
  const book = emptyBook();
  book.lines.push("watch|");
  // As the version before it noted the same card.
  book.marks["watch|tt1|tt1:1:2"] = "0";
  book.items["watch|tt1|tt1:1:2"] = {
    at: 1000,
    v: { type: "series", name: "Show", poster: "", position: 0, duration: 600 },
  };
  look(book, syncLines(self), NOW);
  assert.equal(book.items["watch|tt1|tt1:1:2"].at, 1000);
});

type Title = {
  id: string;
  type: "movie" | "manga";
  name: string;
  poster?: string;
  addedAt: number;
};
const titles = (from: number, to: number, poster = ""): Title[] =>
  Array.from({ length: to - from }, (_, i) => ({
    id: `tt${from + i}`,
    type: "movie",
    name: `Title ${from + i}`,
    ...(poster ? { poster: poster + (from + i) } : {}),
    addedAt: 1,
  }));

function listApp(items: Title[] | null) {
  const { self } = stores();
  if (items) self.putList("big", { name: "Big", items });
  const lines = syncLines(self);
  const book = emptyBook();
  look(book, lines, NOW);
  const ids = () => self.lists()[0].items.map((item) => item.id);
  const sent = () => (book.items["list|big"].v as { items: Array<{ id: string }> }).items;
  return { self, lines, book, ids, sent };
}

/** One exchange, both ways, after a look at both. */
function meetLists(a: ReturnType<typeof listApp>, b: ReturnType<typeof listApp>, now: number) {
  look(a.book, a.lines, now);
  look(b.book, b.lines, now);
  merge(b.book, b.lines, structuredClone(a.book.items), now);
  merge(a.book, a.lines, structuredClone(b.book.items), now);
}

test("a list of 600 titles keeps its end when another device changes the first 500", () => {
  const here = listApp([
    ...titles(0, 600),
    { id: "m1", type: "manga", name: "A Manga", addedAt: 1 },
  ]);
  assert.equal(here.sent().length, 500);
  const there = listApp(null);
  meetLists(here, there, NOW + 1000);
  assert.equal(there.ids().length, 500);

  for (const [round, gone] of ["tt3", "tt4", "tt5"].entries()) {
    const now = NOW + (round + 2) * 10_000;
    there.self.putList("big", {
      name: "Big",
      items: there.self.lists()[0].items.filter((item) => item.id !== gone),
    });
    meetLists(here, there, now);
    // The one that moved up to the first 500 goes over in the next exchange.
    meetLists(here, there, now + 1000);
    assert.equal(here.ids().length, 600 - round);
    assert.ok(!here.ids().includes(gone));
    assert.equal(there.ids().length, 500);
  }
  for (const id of ["tt500", "tt502", "tt599", "m1"]) assert.ok(here.ids().includes(id), id);
  const before = [JSON.stringify(here.book.items), JSON.stringify(there.book.items)];
  meetLists(here, there, NOW + 90_000);
  assert.deepEqual([JSON.stringify(here.book.items), JSON.stringify(there.book.items)], before);
});

test("a list its sender had to cut short takes nothing off, and neither does the answer", () => {
  for (const kept of [7, 0]) {
    const { lines, book, ids } = listApp(titles(0, 20));
    const cut = { name: "Big", items: titles(0, kept) as unknown as Json, more: true };
    merge(book, lines, { "list|big": { at: NOW + 1, v: cut } }, NOW + 1);
    assert.equal(ids().filter((id) => id !== "m1").length, 20, `${kept} sent`);
    // Everything that came was here already, so this is the whole list (BUG 600).
    assert.deepEqual(book.items["list|big"], { at: NOW + 1, v: cut });
    look(book, lines, NOW + 2);
    const whole = book.items["list|big"];
    assert.equal(whole.at, NOW + 2);
    assert.equal((whole.v as { more?: boolean }).more, undefined);
    // The sender keeps what it had to leave out.
    const there = listApp([...titles(0, kept), ...titles(100, 110)]);
    there.book.items["list|big"] = { at: NOW + 1, v: cut };
    merge(there.book, there.lines, { "list|big": structuredClone(whole) }, NOW + 3);
    const rest = titles(100, 110).map(({ id }) => id);
    assert.deepEqual(
      there.ids().filter((id) => rest.includes(id)),
      rest,
    );
    assert.equal(there.ids().length, 30);
    // And it settles.
    assert.equal(look(book, lines, NOW + 4), false);
  }
});

test("a full list of 500 takes nothing off, a shorter one does", () => {
  const { lines, book, ids } = listApp(titles(0, 500));
  const value = (items: Title[]) => ({ name: "Big", items: items as unknown as Json });
  // Two were added in front elsewhere, which pushed the last two out of what is sent.
  const full = [...titles(900, 902), ...titles(0, 498)];
  merge(book, lines, { "list|big": { at: NOW + 1, v: value(full) } }, NOW + 1);
  assert.equal(ids().length, 502);
  assert.deepEqual(ids().slice(-2), ["tt498", "tt499"]);

  const small = listApp(titles(0, 400));
  merge(small.book, small.lines, { "list|big": { at: NOW + 1, v: value(titles(0, 10)) } }, NOW + 1);
  assert.equal(small.ids().length, 10);
});

test("a list that outgrew one sync keeps every title when another device takes one off", () => {
  const long = (from: number, to: number) =>
    titles(from, to).map((item) => ({ ...item, name: `${item.id} ${"\u0416".repeat(150)}` }));
  const here = listApp(titles(0, 300));
  const there = listApp(null);
  meetLists(here, there, NOW + 1000);
  here.self.putList("big", { name: "Big", items: [...titles(0, 300), ...long(2000, 2190)] });
  meetLists(here, there, NOW + 2000);
  const arrived = there.ids().length;
  assert.ok(arrived > 300 && arrived < 490, `${arrived} arrived`);
  assert.equal((here.book.items["list|big"].v as { more?: boolean }).more, true);

  for (const [round, gone] of ["tt3", "tt4", "tt5"].entries()) {
    const now = NOW + (round + 1) * 10_000;
    there.self.putList("big", {
      name: "Big",
      items: there.self.lists()[0].items.filter((item) => item.id !== gone),
    });
    meetLists(here, there, now);
    meetLists(here, there, now + 1000);
    assert.equal(here.ids().length, 489 - round);
    assert.ok(!here.ids().includes(gone));
  }
  const before = [JSON.stringify(here.book.items), JSON.stringify(there.book.items)];
  meetLists(here, there, NOW + 90_000);
  assert.deepEqual([JSON.stringify(here.book.items), JSON.stringify(there.book.items)], before);
});

test("one title with an endless name or id doesn't keep a list at home", () => {
  for (const at of [0, 5, 19]) {
    const items = titles(0, 20);
    items[at].name = "n".repeat(70_000);
    const here = listApp(items);
    assert.equal(here.sent().length, 20);
    const there = listApp(null);
    meetLists(here, there, NOW + 1000);
    assert.equal(there.ids().length, 20);
    assert.equal(here.self.lists()[0].items[at].name.length, 70_000, "kept whole here");
  }
  const items = titles(0, 20);
  items[2].id = `tt${"9".repeat(70_000)}`;
  const here = listApp(items);
  const there = listApp(null);
  meetLists(here, there, NOW + 1000);
  assert.equal(there.ids().length, 19);
  there.self.putList("big", { name: "Big", items: there.self.lists()[0].items.slice(1) });
  meetLists(here, there, NOW + 2000);
  assert.equal(here.ids().length, 19);
  assert.ok(here.ids().includes(items[2].id));
});

test("titles that a cut list left out are not taken off by a third device that never had them", () => {
  const here = listApp(titles(0, 20));
  const cut = { name: "Big", items: titles(0, 7) as unknown as Json, more: true };
  merge(here.book, here.lines, { "list|big": { at: NOW + 1, v: cut } }, NOW + 1);
  const less = { name: "Big", items: titles(1, 7) as unknown as Json };
  merge(here.book, here.lines, { "list|big": { at: NOW + 2, v: less } }, NOW + 2);
  assert.deepEqual(
    here.ids(),
    titles(1, 20).map((item) => item.id),
  );
  assert.equal(here.sent().length, 19, "and the others hear of the rest");
});

test("a list too large for a sync is still sent, without the pictures at its end", () => {
  const poster = `https://image.tmdb.org/${"p".repeat(150)}/`;
  const { sent, book } = listApp(titles(0, 500, poster));
  assert.ok(book.items["list|big"], "sent at all");
  const pictures = sent().map((item) => (item as unknown as Title).poster !== "");
  assert.equal(pictures.length, 500);
  assert.equal(pictures[0], true);
  assert.equal(pictures[499], false);
  assert.ok(new TextEncoder().encode(JSON.stringify(book.items["list|big"].v)).length <= 65_536);
});

// The stores ask the real clock, so these are times that have passed.
const THEN = 1_700_000_000_000;

/** Two devices and what each has under Continue Watching. */
function watchers() {
  const device = () => {
    const { self } = stores();
    const lines = syncLines(self);
    const book = emptyBook();
    return {
      self,
      book,
      lines,
      play: (episode: number, t: number) =>
        self.saveWatching({
          id: "tt1",
          type: "series",
          name: "Harbor Lights",
          season: 1,
          episode,
          positionMs: 60_000,
          durationMs: 600_000,
          t,
        }),
      shows: () => self.watching().map((held) => held.episode),
    };
  };
  const a = device();
  const b = device();
  const meet = (now: number, ...order: (typeof a)[]) => {
    for (let round = 0; round < 3; round++) {
      for (const self of order) look(self.book, self.lines, now);
      for (const self of order)
        for (const other of order)
          if (other !== self) merge(self.book, self.lines, structuredClone(other.book.items), now);
    }
  };
  // First sync with nothing in it, so that what follows are changes.
  meet(THEN, a, b);
  return { a, b, meet };
}

for (const first of ["a", "b"] as const)
  test(`a title taken off takes its older episodes along, heard of from ${first} first`, () => {
    const { a, b, meet } = watchers();
    const order = first === "a" ? [a, b] : [b, a];
    a.play(2, THEN + 1000);
    b.play(7, THEN + 2000);
    // Taken off on the second device before the two ever met.
    look(a.book, a.lines, THEN + 2500);
    look(b.book, b.lines, THEN + 2500);
    b.self.clearWatching("tt1");
    meet(THEN + 5000, ...order);
    assert.deepEqual([a.shows(), b.shows()], [[], []]);
    assert.deepEqual(a.book.items, b.book.items, "both keep the same");

    // Nothing moves after that, and what is played later is back everywhere.
    const before = JSON.stringify([a.book.items, b.book.items]);
    meet(THEN + 9000, ...order);
    assert.equal(JSON.stringify([a.book.items, b.book.items]), before);
    a.play(3, THEN + 10_000);
    meet(THEN + 11_000, ...order);
    assert.deepEqual([a.shows(), b.shows()], [[3], [3]]);
  });

test("an episode older than the one taken off does not come back from a late device", () => {
  const { a, b, meet } = watchers();
  a.play(7, THEN + 1000);
  meet(THEN + 2000, a, b);
  // The second one was offline, played an old episode earlier, and only tells of it now.
  b.play(2, THEN + 3000);
  a.self.clearWatching("tt1");
  look(a.book, a.lines, THEN + 4000);
  look(b.book, b.lines, THEN + 3500);
  meet(THEN + 5000, b, a);
  assert.deepEqual([a.shows(), b.shows()], [[], []]);
});

test("the next episode stays when the one before it is taken off at the same moment", () => {
  const { a, b, meet } = watchers();
  a.play(1, THEN + 1000);
  meet(THEN + 2000, a, b);
  a.play(2, THEN + 3000);
  meet(THEN + 4000, a, b);
  assert.deepEqual([a.shows(), b.shows()], [[2], [2]]);
});

test("a removal from a clock that is days ahead takes no other episode with it", () => {
  const { a } = watchers();
  a.play(3, THEN + 1000);
  look(a.book, a.lines, THEN + 2000);
  merge(a.book, a.lines, { "watch|tt1|tt1:1:2": { at: THEN + 3 * DAY, v: null } }, THEN + 3000);
  assert.deepEqual(a.shows(), [3]);
});

test("a title played again after a removal from a fast clock can still be taken off", () => {
  const { a, b, meet } = watchers();
  a.play(3, THEN + 3 * DAY);
  look(a.book, a.lines, THEN + 3 * DAY);
  meet(THEN + 1000, a, b);
  b.self.clearWatching("tt1");
  meet(THEN + 2000, b, a);
  assert.deepEqual(b.shows(), []);
});
