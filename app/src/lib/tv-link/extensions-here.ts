// Installed extensions are in databases of the web view, and one that is damaged is made anew and
// empty. A kind that had some at the last look and has none at the first look after a start was
// lost that way: nobody took those off, so the other devices must not hear that.

const KEY = "harbor.tvlink.extensions.v1";

type Kinds = Record<string, string[]>;

function read(): Kinds {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, keys]) => Array.isArray(keys)));
  } catch {
    return {};
  }
}

export function extensionsHere() {
  const lost = new Set<string>();
  let known: string | null = null;
  return {
    /** What is installed now, by kind. Only to be told once everything has been read. */
    note: (now: Kinds): void => {
      if (known === null)
        for (const [kind, keys] of Object.entries(read()))
          if (!now[kind]?.length) for (const key of keys) lost.add(key);
      for (const key of Object.values(now).flat()) lost.delete(key);
      const text = JSON.stringify(now);
      if (text === known) return;
      known = text;
      try {
        localStorage.setItem(KEY, text);
      } catch {
        // Then nothing is known of them at the next start.
      }
    },
    /** True for one that was lost and isn't back yet. */
    lost: (key: string): boolean => lost.has(key),
  };
}
