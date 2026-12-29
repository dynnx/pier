const running = new Set<() => void>();

/**
 * Runs a write that asks this device's lists again when its turn comes. Signing out empties those
 * lists, so a write that is still on its way then goes on with what they held just before.
 */
export async function runWrite<L extends object, T>(
  lists: () => L,
  write: (lists: () => L & { held?: boolean }) => Promise<T>,
): Promise<T> {
  let kept: (L & { held?: boolean }) | undefined;
  const hold = () => {
    kept ??= { ...lists(), held: true };
  };
  running.add(hold);
  try {
    return await write(() => kept ?? lists());
  } finally {
    running.delete(hold);
  }
}

/** To be called before an account's lists are emptied: its writes still go out, with its own key. */
export function holdRunningWrites(): void {
  for (const hold of running) hold();
}
