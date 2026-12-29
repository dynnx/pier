import type { DebridResult } from "./types";

const ADD_LIMIT_MS = 20_000;

/**
 * Asks an account to add a torrent. Back doesn't cut this off: the account may have added it by
 * then, and only the answer says under which number. It is waited for apart, and `undo` removes it.
 */
export async function addTorrent<T>(
  signal: AbortSignal,
  add: (signal: AbortSignal) => Promise<DebridResult<T>>,
  undo: (added: T) => void,
): Promise<DebridResult<T>> {
  const stopped: DebridResult<T> = { ok: false, code: "aborted", status: 0 };
  if (signal.aborted) return stopped;
  const asked = add(AbortSignal.timeout(ADD_LIMIT_MS));
  let stop = () => {};
  const back = new Promise<null>((done) => {
    stop = () => done(null);
    signal.addEventListener("abort", stop);
  });
  const answer = await Promise.race([asked, back]);
  signal.removeEventListener("abort", stop);
  if (answer) return answer;
  void asked.then((late) => late.ok && undo(late.data)).catch(() => {});
  return stopped;
}
