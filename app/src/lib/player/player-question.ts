/**
 * A question asked inside the player, in place of a system box: that one holds the whole window,
 * its X too, and outlives what it asked about. Shown by player-question-card.tsx.
 */
export type PlayerQuestion = {
  text: string;
  yes: string;
  /** A no that is kept. Without it there is only "Not now". */
  no?: string;
};

type Open = PlayerQuestion & {
  /** null: no answer. */
  answer: (yes: boolean | null) => void;
};

let open: Open | null = null;
let players = 0;
const listeners = new Set<() => void>();

function set(next: Open | null): void {
  open = next;
  for (const listener of listeners) listener();
}

/** null: closed, or gone with the channel. Never an answer without a player that shows it. */
export function askInPlayer(question: PlayerQuestion): Promise<boolean | null> {
  if (!players) return Promise.resolve(null);
  open?.answer(null);
  return new Promise((resolve) => {
    const asked: Open = {
      ...question,
      answer: (yes) => {
        if (open === asked) set(null);
        resolve(yes);
      },
    };
    set(asked);
  });
}

/** A player that shows questions, for as long as what it plays stays the same. */
export function showPlayerQuestions(): () => void {
  players++;
  return () => {
    players--;
    open?.answer(null);
  };
}

export const canAskInPlayer = () => players > 0;
export const playerQuestion = () => open;

export function subscribePlayerQuestion(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
