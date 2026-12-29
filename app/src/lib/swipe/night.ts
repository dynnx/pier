import { plainText } from "@/lib/together/carry";
import { publicPicture } from "@/lib/together/simple/scrub";
import { closest, DECK_SIZE, type SwipeCard, type Votes } from "./deck";

/**
 * Movie night: everyone in a Watch Together room answers the same titles on their own screen, and the
 * first title all of them like is shown to all at once.
 *
 * Nobody runs it alone, because anyone can leave or lose the connection. Each person says all of their
 * own answers every time, so a lost message is made good by the next one. Only calling the match is
 * one person's job: whoever dealt the titles, or else the one who has been in the room longest.
 *
 * No screen and no network in here: `send` and `start` come from outside.
 */

/** 1 yes, 0 no, - not answered, x not open to this person. One character for each title. */
type Answers = string;

export type NightGame = {
  /** Which game of this room. Of two dealt at once, everyone takes the one whose id comes first. */
  n: number;
  id: string;
  by: string;
  /** Only titles for a child of this age. */
  age: number | null;
  cards: readonly SwipeCard[];
};

export type NightPerson = { id: string; name: string; joinedAt: number; away?: boolean };
export type NightAllowed = { movies: boolean; shows: boolean; anime: boolean };

export type NightView = {
  game: NightGame | null;
  /** This Pier takes part. */
  playing: boolean;
  /** Who takes part and is here right now, this Pier included. */
  players: readonly NightPerson[];
  /** The title to answer now, and the one under it. */
  card: SwipeCard | null;
  next: SwipeCard | null;
  /** This one is number `at` of `total`. */
  at: number;
  total: number;
  canUndo: boolean;
  match: SwipeCard | null;
  /** Everyone went through everything without a match: the closest ones. */
  closest: readonly SwipeCard[] | null;
  /** Someone pressed Play and it is about to open. */
  starting: boolean;
  /** This Pier is in the room right now. */
  online: boolean;
  /** The match is one that this profile may not open. */
  shut: boolean;
};

export type NightHooks = {
  me: string;
  send: (body: object) => void;
  /** Opens the title for the whole room. Called on one Pier only. */
  start: (card: SwipeCard) => void;
  /** Titles that turn out to be too old for this age. */
  tooOld?: (cards: readonly SwipeCard[], age: number) => Promise<ReadonlySet<string>>;
};

const TELL_MS = 80;
const TELL_GAP_MS = 1_000;
/** How long whoever starts the title gets before another press starts it from here. */
const START_MS = 5_000;
const MOST_GAMES = 1_000_000;
const PUBLIC_ID = /^(tt\d{5,12}|tmdb:(movie|tv):\d{1,10}|(kitsu|mal|anilist):\d{1,10})$/;
const ANIME_ID = /^(kitsu|mal|anilist):/;

/** What may go to other people of a title, or null. The same check on both sides. */
export function nightCard(value: unknown): SwipeCard | null {
  if (!value || typeof value !== "object") return null;
  const { id, type, name, year, poster, anime } = value as Record<string, unknown>;
  if (typeof id !== "string" || !PUBLIC_ID.test(id)) return null;
  if (type !== "movie" && type !== "series") return null;
  const title = plainText(name, 160);
  const imdb = /^tt\d+$/.test(id) ? id : null;
  const picture =
    publicPicture(poster) ??
    (imdb ? `https://images.metahub.space/poster/medium/${imdb}/img` : null);
  if (!title || !picture) return null;
  return {
    id,
    type,
    name: title,
    poster: picture,
    ...(typeof year === "string" && /^\d{4}$/.test(year) ? { year } : {}),
    ...(anime === true || ANIME_ID.test(id) ? { anime: true } : {}),
  };
}

export const NO_NIGHT: NightView = {
  game: null,
  playing: false,
  players: [],
  card: null,
  next: null,
  at: 0,
  total: 0,
  canUndo: false,
  match: null,
  closest: null,
  starting: false,
  online: false,
  shut: false,
};

const IN_ROOM: NightView = { ...NO_NIGHT, online: true };

export class Night {
  private game: NightGame | null = null;
  /** The number of the newest game seen in this room, so an old one never comes back. */
  private last = 0;
  private mine: Answers | null = null;
  private others = new Map<string, Answers>();
  private match: number | null = null;
  private startedAt = 0;
  private asked = 0;
  private allowed: NightAllowed = { movies: true, shows: true, anime: true };

  private room: string | null = null;
  private joined = false;
  private people = new Map<string, NightPerson>();
  private host: string | null = null;

  private tellTimer: ReturnType<typeof setTimeout> | null = null;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private toldAt = 0;
  private askedAt = 0;

  private seen: NightView = NO_NIGHT;
  private listeners = new Set<() => void>();
  private readonly hooks: NightHooks;

  constructor(hooks: NightHooks) {
    this.hooks = hooks;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly view = (): NightView => this.seen;

  /** What Watch Together knows of the room. A connection that dropped keeps the game going here. */
  setRoom(
    room: string | null,
    joined: boolean,
    people: readonly NightPerson[],
    host: string | null,
  ): void {
    if (room !== this.room) {
      this.room = room;
      this.forget();
      this.last = 0;
      this.people.clear();
      this.joined = false;
    }
    this.host = host;
    const before = this.people;
    this.people = new Map(people.map((one) => [one.id, one]));
    // Whoever is away may close it there without a word; whoever comes back still playing says so.
    for (const id of this.others.keys()) {
      const one = this.people.get(id);
      if (!one || one.away) this.others.delete(id);
    }
    if (this.game && this.mine === null && this.others.size === 0) this.game = null;
    const back = joined && !this.joined;
    this.joined = joined;
    if (back) {
      this.askedAt = 0;
      this.ask();
      this.tellSoon();
    } else if (joined && people.some((one) => !one.away && (before.get(one.id)?.away ?? true)))
      this.tellSoon();
    this.judge();
    this.show();
  }

  /** Deals the titles and takes part. False when none of them may be shown to others. */
  begin(
    cards: readonly SwipeCard[],
    age: number | null,
    allowed = this.allowed,
    /** The game that was here when the titles began to load. One begun since is joined instead. */
    over?: string | null,
  ): boolean {
    if (over !== undefined && this.game && this.game.id !== over) {
      this.join(allowed);
      return true;
    }
    const open = cards.map(nightCard).filter((card) => card !== null);
    if (open.length === 0 || !this.joined) return false;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 20);
    this.allowed = allowed;
    this.take({ n: Math.min(this.last + 1, MOST_GAMES), id, by: this.hooks.me, age, cards: open });
    this.enter();
    this.tell();
    return true;
  }

  join(allowed = this.allowed): void {
    if (!this.game) return;
    this.allowed = allowed;
    if (this.mine === null) this.enter();
    this.sayMine();
    this.judge();
    this.show();
  }

  /** What this profile may open, when it changes in the middle of a game. */
  allow(allowed: NightAllowed): void {
    const { movies, shows, anime } = this.allowed;
    if (movies === allowed.movies && shows === allowed.shows && anime === allowed.anime) return;
    this.allowed = allowed;
    if (this.mine === null || !this.game) return;
    this.kept = { id: this.game.id, mine: this.mine };
    this.enter();
    this.sayMine();
    this.judge();
    this.show();
  }

  leave(): void {
    if (this.mine === null) return;
    // Closed by accident: the answers are still there on the way back in.
    this.kept = { id: this.game?.id ?? "", mine: this.mine };
    this.mine = null;
    if (this.game) this.send("out", {});
    if (this.others.size === 0) this.game = null;
    this.show();
  }

  /** The title opened: this game is done for this Pier. */
  finish(): void {
    if (!this.game) return;
    this.done = this.game.id;
    this.forget();
    this.show();
  }

  answer(cardId: string, like: boolean): void {
    const at = this.game?.cards.findIndex((card) => card.id === cardId) ?? -1;
    if (this.match !== null || this.mine?.[at] !== "-") return;
    this.put(at, like ? "1" : "0");
  }

  undo(): void {
    if (this.match !== null || this.mine === null) return;
    const at = Math.max(this.mine.lastIndexOf("1"), this.mine.lastIndexOf("0"));
    if (at >= 0) this.put(at, "-");
  }

  /** The match, or one of the closest ones. */
  play(cardId: string): void {
    const { game } = this;
    if (!game || this.mine === null || this.seen.shut) return;
    const at = game.cards.findIndex((card) => card.id === cardId);
    const open =
      this.match === null ? this.seen.closest?.includes(game.cards[at]) : at === this.match;
    if (!open) return;
    const now = Date.now();
    if (now - Math.max(this.asked, this.startedAt) < START_MS) return;
    // Whoever should have started it had the time to.
    const mine = this.starter() === this.hooks.me || this.asked > 0;
    this.wait();
    if (mine) this.startNow(at);
    else this.send("play", { card: at });
    this.show();
  }

  receive(from: string, body: Record<string, unknown>): void {
    if (from === this.hooks.me || !this.people.has(from)) return;
    if (body.k === "ask") {
      this.tellSoon();
      // Closed there while the connection was away, so "out" never came.
      if (body.idle !== true || !this.others.has(from)) return;
      this.gone(from);
      this.judge();
      this.show();
      return;
    }
    const { n, id } = body;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MOST_GAMES) return;
    // Nobody can use up the numbers for the rest of the room.
    if (n > this.last + 50) return;
    if (typeof id !== "string" || !/^[a-z0-9]{6,24}$/.test(id) || id === this.done) return;
    if (body.k === "game") this.dealt(n, id, body);
    if (this.game?.id !== id || this.game.n !== n) {
      // They are in a game whose titles never got here.
      if (body.k === "in" && (n > this.last || (n === this.last && !this.game))) this.ask();
      return;
    }
    const total = this.game.cards.length;
    const at = body.card;
    const card =
      typeof at === "number" && Number.isInteger(at) && at >= 0 && at < total ? at : null;
    if (body.k === "in") {
      const { votes } = body;
      if (typeof votes !== "string" || votes.length !== total || !/^[01x-]+$/.test(votes)) return;
      this.others.set(from, votes);
      // Only one Pier calls the match, so two of them never disagree for long: the earlier title stays.
    } else if (body.k === "match" && card !== null)
      this.match = this.match === null ? card : Math.min(this.match, card);
    else if (body.k === "out") {
      this.gone(from);
    } else if (body.k === "play" && card !== null) {
      const fits = this.match === null ? this.noneLeft() : this.match === card;
      if (fits && this.startedAt === 0 && this.mine !== null && this.starter() === this.hooks.me)
        this.startNow(card);
    } else if (body.k === "start") this.wait();
    this.judge();
    this.show();
  }

  stop(): void {
    if (this.tellTimer) clearTimeout(this.tellTimer);
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.tellTimer = this.waitTimer = null;
    this.listeners.clear();
  }

  // ── Inside ─────────────────────────────────────────────────────────────────────────────────────

  private kept: { id: string; mine: Answers } | null = null;
  /** The last game that ended here, which someone else may still speak of. */
  private done: string | null = null;

  private forget(): void {
    this.game = null;
    this.mine = null;
    this.others.clear();
    this.match = null;
    this.startedAt = this.asked = 0;
  }

  private gone(from: string): void {
    this.others.delete(from);
    if (this.mine === null && this.others.size === 0) this.game = null;
  }

  private take(game: NightGame): void {
    this.forget();
    this.game = game;
    this.last = game.n;
  }

  private dealt(n: number, id: string, body: Record<string, unknown>): void {
    const now = this.game;
    if (n < this.last || (n === this.last && now && now.id <= id)) return;
    if (!Array.isArray(body.cards) || body.cards.length === 0 || body.cards.length > DECK_SIZE)
      return;
    const cards = body.cards.map(nightCard).filter((card) => card !== null);
    // Answers go by a title's place, so a deck counts whole or not at all.
    if (cards.length !== body.cards.length || new Set(cards.map((c) => c.id)).size !== cards.length)
      return;
    const by = typeof body.by === "string" ? body.by.slice(0, 64) : "";
    const age = typeof body.age === "number" && body.age >= 0 && body.age <= 17 ? body.age : null;
    const playing = this.mine !== null;
    this.take({ n, id, by, age, cards });
    if (!playing) return;
    this.enter();
    this.sayMine();
  }

  private enter(): void {
    const game = this.game!;
    const { movies, shows, anime } = this.allowed;
    this.mine = game.cards
      .map((card, i) =>
        !(card.type === "movie" ? movies : shows) || (card.anime && !anime)
          ? "x"
          : this.kept?.id === game.id
            ? this.kept.mine[i].replace("x", "-")
            : "-",
      )
      .join("");
    if (game.age === null || !this.hooks.tooOld) return;
    // Whoever dealt says these are for a child. What this Pier knows better, it closes.
    void this.hooks
      .tooOld(game.cards, game.age)
      .then((old) => {
        if (this.game !== game || this.mine === null || old.size === 0) return;
        this.mine = [...this.mine]
          .map((one, i) => (old.has(game.cards[i].id) ? "x" : one))
          .join("");
        this.sayMine();
        this.judge();
        this.show();
      })
      .catch(() => {});
  }

  private put(at: number, answer: string): void {
    this.mine = this.mine!.slice(0, at) + answer + this.mine!.slice(at + 1);
    this.sayMine();
    this.judge();
    this.show();
  }

  private here(): [string, Answers][] {
    const all: [string, Answers][] = this.mine === null ? [] : [[this.hooks.me, this.mine]];
    for (const [id, votes] of this.others) if (!this.people.get(id)?.away) all.push([id, votes]);
    return all;
  }

  /** The one who calls the match and hands the titles to whoever comes in. */
  private judgeId(): string | null {
    const here = this.here().map(([id]) => id);
    if (this.game && here.includes(this.game.by)) return this.game.by;
    const since = (id: string) => this.people.get(id)?.joinedAt ?? Infinity;
    return here.sort((a, b) => since(a) - since(b) || (a < b ? -1 : 1))[0] ?? null;
  }

  /** The room's host opens a title for everyone. Someone else only if the host isn't taking part. */
  private starter(): string | null {
    const here = this.here().map(([id]) => id);
    return this.host && here.includes(this.host) ? this.host : this.judgeId();
  }

  private judge(): void {
    if (!this.game || this.match !== null || this.mine === null) return;
    if (this.judgeId() !== this.hooks.me) return;
    const all = this.here().map(([, votes]) => votes);
    if (all.length < 2) return;
    const at = this.game.cards.findIndex((_, i) => all.every((votes) => votes[i] === "1"));
    if (at < 0) return;
    this.match = at;
    this.send("match", { card: at });
  }

  private startNow(at: number): void {
    const now = Date.now();
    if (now - this.startedAt < START_MS || this.mine?.[at] === "x") return;
    this.startedAt = now;
    this.wait();
    const card = this.game!.cards[at];
    this.send("start", {});
    this.hooks.start(card);
  }

  /** Until the title opens, or did not and may be pressed again. */
  private wait(): void {
    this.asked = Date.now();
    if (this.waitTimer) clearTimeout(this.waitTimer);
    this.waitTimer = setTimeout(() => this.show(), START_MS + 20);
  }

  private closed(at: number): boolean {
    return this.here().some(([, votes]) => votes[at] === "x");
  }

  private noneLeft(): boolean {
    const all = this.here();
    return (
      all.length > 1 &&
      this.match === null &&
      this.game!.cards.every((_, i) => this.closed(i) || all.every(([, v]) => v[i] !== "-"))
    );
  }

  private send(k: string, more: object): void {
    if (this.joined && this.game) this.hooks.send({ k, n: this.game.n, id: this.game.id, ...more });
  }

  private sayMine(): void {
    if (this.mine !== null) this.send("in", { votes: this.mine });
  }

  private ask(): void {
    if (!this.joined || Date.now() - this.askedAt < TELL_GAP_MS) return;
    this.askedAt = Date.now();
    this.hooks.send({ k: "ask", ...(this.mine === null && { idle: true }) });
  }

  /** For whoever came in or missed something: once for all of them, and not all the time. */
  private tellSoon(): void {
    if (this.tellTimer) return;
    this.tellTimer = setTimeout(
      () => {
        this.tellTimer = null;
        this.tell();
      },
      Math.max(TELL_MS, this.toldAt + TELL_GAP_MS - Date.now()),
    );
  }

  private tell(): void {
    if (this.mine === null || !this.game) {
      this.show();
      return;
    }
    this.toldAt = Date.now();
    if (this.judgeId() === this.hooks.me) {
      const { by, age, cards } = this.game;
      this.send("game", { by, age, cards });
      if (this.match !== null) this.send("match", { card: this.match });
    }
    this.sayMine();
    this.show();
  }

  private show(): void {
    const next = this.look();
    this.seen = next;
    for (const listener of this.listeners) listener();
  }

  private look(): NightView {
    const { game, mine } = this;
    if (!game) return this.joined ? IN_ROOM : NO_NIGHT;
    const here = this.here();
    const open = game.cards.map((_, i) => i).filter((i) => !this.closed(i));
    const left = mine === null || this.match !== null ? [] : open.filter((i) => mine[i] === "-");
    const votes = here.map(([, one]) =>
      Object.fromEntries(open.filter((i) => one[i] === "1").map((i) => [game.cards[i].id, true])),
    ) satisfies Votes[];
    const matched = this.match === null ? null : game.cards[this.match];
    return {
      game,
      playing: mine !== null,
      players: here.flatMap(([id]) => this.people.get(id) ?? []),
      card: game.cards[left[0]] ?? null,
      next: game.cards[left[1]] ?? null,
      at: open.length - left.length + 1,
      total: open.length,
      canUndo: !!mine && this.match === null && /[01]/.test(mine),
      match: matched,
      closest: mine !== null && this.noneLeft() ? closest(game.cards, votes) : null,
      starting: this.asked > 0 && Date.now() - this.asked < START_MS,
      online: this.joined,
      shut: !!mine && this.match !== null && mine[this.match] === "x",
    };
  }
}
