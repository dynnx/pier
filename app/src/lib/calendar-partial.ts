const partial = new WeakSet<object>();

/** The lists that came; one that could not load is empty. Rejects only when none of them came. */
export async function listsThatCame<T extends unknown[][]>(lists: {
  [K in keyof T]: Promise<T[K]>;
}): Promise<{ lists: T; complete: boolean }> {
  const done = await Promise.allSettled(lists);
  const failed = done.filter((list) => list.status === "rejected");
  if (failed.length > 0 && failed.length === done.length) throw failed[0].reason;
  for (const { reason } of failed) console.warn("[calendar] one list could not load", reason);
  return {
    lists: done.map((list) => (list.status === "fulfilled" ? list.value : [])) as T,
    complete: failed.length === 0,
  };
}

/** Rows a list is missing from. They are shown but not kept, so the next look asks again. */
export function markPartial<T extends object>(rows: T): T {
  partial.add(rows);
  return rows;
}

export function isPartial(rows: object): boolean {
  return partial.has(rows);
}
