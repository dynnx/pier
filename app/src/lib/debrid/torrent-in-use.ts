import { addTorrent } from "./add-torrent";
import type { DebridResult } from "./types";

/**
 * One torrent and the plays that are at it. Adding it twice can give the same one back, so a play
 * that was left must not remove it while the next one waits for it: only the last to go does.
 */
export type TorrentInUse<Before> = {
  plays: number;
  /** What was known before the first of them. */
  before: Before;
  /** The numbers the account gave it. */
  ids: Set<string>;
  /** Those of them that got as far as their files, so they stay. */
  stays: Set<string>;
  removing?: Promise<void>;
};
const IN_USE = new Map<string, TorrentInUse<unknown>>();

/**
 * Adds a torrent and plays from it. When the last play of it ends, what they added and didn't play is
 * removed again: `ours` picks those from the numbers.
 */
export async function playTorrent<Added, Before, Link>(
  key: string,
  signal: AbortSignal,
  account: {
    before: () => Before;
    add: (signal: AbortSignal) => Promise<DebridResult<Added>>;
    idOf: (added: Added) => string | undefined;
    ours: (ids: string[], before: Before) => Promise<string[]>;
    remove: (id: string) => Promise<void>;
  },
  play: (added: Added, torrent: TorrentInUse<Before>) => Promise<DebridResult<Link>>,
): Promise<DebridResult<Link>> {
  // Adding it while it is being removed would give back the one that is about to go.
  while (IN_USE.get(key)?.removing) await IN_USE.get(key)!.removing;
  const mine = (IN_USE.get(key) as TorrentInUse<Before> | undefined) ?? {
    plays: 0,
    before: account.before(),
    ids: new Set<string>(),
    stays: new Set<string>(),
  };
  IN_USE.set(key, mine);
  mine.plays++;
  const leave = async (): Promise<void> => {
    if (--mine.plays > 0) return;
    const left = [...mine.ids].filter((id) => !mine.stays.has(id));
    const ours = left.length === 0 ? [] : await account.ours(left, mine.before);
    // Played again in the meantime.
    if (mine.plays > 0) return;
    if (ours.length > 0)
      await (mine.removing = Promise.all(ours.map(account.remove)).then(() => {}));
    if (IN_USE.get(key) === mine) IN_USE.delete(key);
  };

  let asked = null as Promise<DebridResult<Added>> | null;
  let added = false;
  let gone = Promise.resolve();
  let answer: DebridResult<Link>;
  try {
    const add = await addTorrent(
      signal,
      (own) => (asked = account.add(own)),
      () => {},
    );
    added = add.ok;
    answer = add.ok ? await play(add.data, mine) : add;
  } finally {
    // After Back the account can still be about to answer the adding.
    gone = Promise.resolve(asked)
      .then((add) => {
        const id = add?.ok && account.idOf(add.data);
        if (id) mine.ids.add(id);
      })
      .catch(() => {})
      .then(leave);
  }
  // The next source starts on a cleared account, but Back during the adding and a dead network don't wait.
  if (added && !answer.ok && answer.code !== "network-error") await gone;
  return answer;
}
