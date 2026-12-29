import { useSyncExternalStore } from "react";

type Step = "busy" | "done";
type State = {
  steps: ReadonlyMap<string, Step>;
  errors: ReadonlyMap<string, unknown>;
  /** When each was added here, newest last, for the ones that keep no date of their own. */
  added: ReadonlyMap<string, number>;
};

/** Long enough for the ring to be seen turning, however fast the answer is. */
const SHOWN_MS = 450;
const DONE_MS = 1100;

let state: State = { steps: new Map(), errors: new Map(), added: new Map() };
const listeners = new Set<() => void>();

function set(change: Partial<State>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}
const withKey = <V>(map: ReadonlyMap<string, V>, key: string, value: V): Map<string, V> =>
  new Map(map).set(key, value);
function without<V>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const read = () => state;

/** What is being added, just got added, or could not be. Outlives the page, so leaving it while
 * something is being added loses nothing. */
export const useAdding = (): State => useSyncExternalStore(subscribe, read, read);

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
let line: Promise<unknown> = Promise.resolve();

/** Adds or updates one. Several can be asked for; they go one after another. */
export function start(key: string, work: () => Promise<unknown>): Promise<boolean> {
  if (state.steps.get(key) === "busy") return Promise.resolve(false);
  set({ steps: withKey(state.steps, key, "busy"), errors: without(state.errors, key) });
  const job = line.then(async () => {
    try {
      await Promise.all([work(), pause(SHOWN_MS)]);
    } catch (error) {
      set({ steps: without(state.steps, key), errors: withKey(state.errors, key, error) });
      return false;
    }
    set({ steps: withKey(state.steps, key, "done"), added: withKey(state.added, key, Date.now()) });
    setTimeout(() => {
      if (state.steps.get(key) === "done") set({ steps: without(state.steps, key) });
    }, DONE_MS);
    return true;
  });
  line = job;
  return job;
}
