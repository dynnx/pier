// What still has to be written when Pier closes, such as the place in a game that is running.

/** The native side closes the window after 1.2 s, whatever is still going on. */
const LONGEST_MS = 900;
const waiting = new Set<() => Promise<unknown>>();

/** Pier waits for `work` before it closes. The return value takes it off again. */
export function beforeClosing(work: () => Promise<unknown>): () => void {
  const entry = () => work();
  waiting.add(entry);
  return () => void waiting.delete(entry);
}

/** Does all of it at once. Never fails, and never holds the window longer than it may. */
export async function finishClosingWork(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const all = Promise.allSettled([...waiting].map(async (work) => work()));
  const late = new Promise((done) => {
    timer = setTimeout(done, LONGEST_MS);
  });
  await Promise.race([all, late]);
  clearTimeout(timer);
}
