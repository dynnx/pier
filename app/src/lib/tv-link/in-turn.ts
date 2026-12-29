/** Works through changes one after the other, also past one that fails, and says so once nothing is left. */
export function inTurn<T>(work: (one: T) => Promise<void>, idle: () => void): (one: T) => void {
  const queue: { one: T }[] = [];
  let working = false;
  const drain = async (): Promise<void> => {
    working = true;
    try {
      for (let next = queue.shift(); next; next = queue.shift())
        await work(next.one).catch((error) =>
          console.warn("[tv-link] a synced change could not be made", error),
        );
    } finally {
      working = false;
      idle();
    }
  };
  return (one) => {
    queue.push({ one });
    if (!working) void drain();
  };
}
