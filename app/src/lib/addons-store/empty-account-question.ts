import { forgetAsked, noteAsked, noteOpened, type EmptyAccount } from "./empty-account";

export type EmptyAccountQuestion = { account: EmptyAccount; busy: boolean };

let state: EmptyAccountQuestion | null = null;
const listeners = new Set<() => void>();

function publish(next: EmptyAccountQuestion | null): void {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the question. Without an answer it comes back at the next start, and not before. */
export function askEmptyAccount(account: EmptyAccount): void {
  if (state?.busy) return;
  noteOpened(account.key);
  publish({ account, busy: false });
}

/** True when the person said yes and the account has the add-ons. */
export async function answerEmptyAccount(yes: boolean): Promise<boolean> {
  const open = state;
  if (!open || open.busy) return false;
  if (!yes) {
    noteAsked(open.account.key);
    publish(null);
    return false;
  }
  publish({ ...open, busy: true });
  const done = await open.account.put().catch(() => false);
  if (done) noteAsked(open.account.key);
  else forgetAsked(open.account.key);
  publish(null);
  return done;
}

export function getEmptyAccountQuestion(): EmptyAccountQuestion | null {
  return state;
}

export function subscribeEmptyAccountQuestion(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
