/**
 * Swipe to choose, as plain rules: everyone answers the same titles, and the first title all of them
 * said yes to is the match. No screen and no network in here.
 */

export type SwipeCard = {
  id: string;
  type: "movie" | "series";
  name: string;
  year?: string;
  poster: string;
  /** For a room, where somebody else may have anime hidden. */
  anime?: boolean;
};

/** A place in `votes`. On a phone game the phone is 1. */
export type Person = number;
export type Votes = Readonly<Record<string, boolean>>;

export type SwipeGame = {
  id: string;
  cards: readonly SwipeCard[];
  /** One for each person, two at least. */
  votes: readonly Votes[];
  /** The id of the first title everyone liked. */
  match: string | null;
};

export const DECK_SIZE = 30;
/** Cards one person answers before handing over, so nobody waits long and nobody sees a yes. */
export const ROUND = 5;

type Candidate = {
  id: string;
  type: string;
  name: string;
  poster?: string | null;
  year?: string | null;
  anime?: boolean;
};

/** The titles for one game: each once, each with a poster, in the order given. */
export function buildDeck(candidates: readonly Candidate[], size = DECK_SIZE): SwipeCard[] {
  const ids = new Set<string>();
  const names = new Set<string>();
  const deck: SwipeCard[] = [];
  for (const { id, type, name, poster, year, anime } of candidates) {
    if (deck.length >= size) break;
    if ((type !== "movie" && type !== "series") || !id || !name.trim() || !poster) continue;
    // The same film can come from two lists under two ids.
    const key = `${type}:${name.trim().toLowerCase()}:${year ?? ""}`;
    if (ids.has(id) || names.has(key)) continue;
    ids.add(id);
    names.add(key);
    deck.push({ id, type, name, poster, ...(year ? { year } : {}), ...(anime ? { anime } : {}) });
  }
  return deck;
}

/** One from each list in turn, so a deck of films and shows is not all films first. */
export function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

export const MOST_PEOPLE = 6;

export function startGame(id: string, cards: readonly SwipeCard[], people = 2): SwipeGame {
  return { id, cards, votes: Array.from({ length: Math.max(2, people) }, () => ({})), match: null };
}

const likes = (votes: Votes, cardId: string): boolean =>
  Object.hasOwn(votes, cardId) && votes[cardId];

/** The first answer counts. Unknown titles, second answers and anything after a match do nothing. */
export function vote(game: SwipeGame, person: Person, cardId: string, like: boolean): SwipeGame {
  if (game.match || !game.votes[person] || Object.hasOwn(game.votes[person], cardId)) return game;
  if (!game.cards.some((card) => card.id === cardId)) return game;
  const votes = game.votes.map((one, at) => (at === person ? { ...one, [cardId]: like } : one));
  return { ...game, votes, match: votes.every((one) => likes(one, cardId)) ? cardId : null };
}

/** Takes back the last answer of `person`, but never one that already made the match. */
export function undoVote(game: SwipeGame, person: Person): SwipeGame {
  if (game.match) return game;
  const last = game.cards.filter((card) => Object.hasOwn(game.votes[person], card.id)).pop();
  if (!last) return game;
  const { [last.id]: _, ...mine } = game.votes[person];
  return { ...game, votes: game.votes.map((one, at) => (at === person ? mine : one)) };
}

/** Titles liked by the most people, for when none was liked by all. Never one nobody liked. */
export function closest(
  cards: readonly SwipeCard[],
  votes: readonly Votes[],
  most = 3,
): SwipeCard[] {
  return cards
    .map((card) => ({ card, by: votes.filter((one) => likes(one, card.id)).length }))
    .filter(({ by }) => by > 0)
    .sort((a, b) => b.by - a.by)
    .slice(0, most)
    .map(({ card }) => card);
}

export function answered(game: SwipeGame, person: Person): number {
  return Object.keys(game.votes[person]).length;
}

export function nextCard(game: SwipeGame, person: Person): SwipeCard | null {
  if (game.match) return null;
  return game.cards.find((card) => !Object.hasOwn(game.votes[person], card.id)) ?? null;
}

export function matchedCard(game: SwipeGame): SwipeCard | null {
  return game.cards.find((card) => card.id === game.match) ?? null;
}

/** Everyone went through everything and they never agreed. */
export function noMatch(game: SwipeGame): boolean {
  return !game.match && game.votes.every((_, person) => !nextCard(game, person));
}

/**
 * Whose turn it is on a shared screen. Whoever ends a round also starts the next one, which halves
 * how often the screen changes hands.
 */
export function turnOf(game: SwipeGame): Person {
  const people = game.votes.map((_, person) => person);
  for (let start = 0, round = 0; start < game.cards.length; start += ROUND, round++) {
    const end = Math.min(start + ROUND, game.cards.length);
    const next = (round % 2 === 0 ? people : people.slice().reverse()).find(
      (person) => answered(game, person) < end,
    );
    if (next !== undefined) return next;
  }
  return 0;
}

/** How far a card has to travel, or how fast it has to leave, to count as an answer. */
export function swipeAnswer(dx: number, velocity: number, width: number): boolean | null {
  const far = Math.abs(dx) > Math.min(140, width * 0.3);
  const flung =
    Math.abs(velocity) > 0.55 && Math.abs(dx) > 30 && Math.sign(velocity) === Math.sign(dx);
  return far || flung ? dx > 0 : null;
}
