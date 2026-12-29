import { harmless, harmlessEntry, isBag, isWhole, LEAVE } from "./backup-without-keys";

export type Rule = {
  /** This list goes whole or not at all. */
  whole: boolean;
  /** For a list with entries that go whole or not at all: whether this one never goes. */
  staysHere?: (item: unknown) => boolean;
  /** For any other list: whether this entry never goes, for more reasons than an address in it. */
  leaves?: (item: unknown) => boolean;
  /** Where the file says that it left something out. */
  gaps?: ReadonlySet<string>;
  /** An entry with the same id is only the same one when its name is too. */
  sameName?: boolean;
};

const idOf = (item: unknown) => (isBag(item) && item.id != null ? String(item.id) : null);

/**
 * What a file holds, with what it could not hold added from this device. Whatever it does hold
 * wins, and what it could have held but doesn't is gone.
 */
export function keepOwn(file: unknown, own: unknown, rule: Rule, path: string[] = []): unknown {
  if (Array.isArray(file) && Array.isArray(own)) {
    const byId = new Map<string, number>();
    const byText = new Map<string, number>();
    file.forEach((item, at) => {
      const id = idOf(item);
      if (id != null && !byId.has(id)) byId.set(id, at);
      byText.set(JSON.stringify(item), at);
    });
    const items = [...file];
    // Each of this device's own goes behind the one it follows here.
    const behind = new Map<number, unknown[]>();
    let last = -1;
    for (const item of own) {
      const kept = harmless(item, rule.whole);
      const id = idOf(item);
      const at =
        byText.get(JSON.stringify(kept === LEAVE ? item : kept)) ??
        (id == null ? undefined : byId.get(id));
      if (at !== undefined) {
        if (!rule.staysHere)
          items[at] = keepOwn(items[at], item, rule, id == null ? path : [...path, id]);
        last = at;
      } else if (rule.staysHere ? rule.staysHere(item) : kept === LEAVE || rule.leaves?.(item))
        behind.set(last, [...(behind.get(last) ?? []), item]);
    }
    return [
      ...(behind.get(-1) ?? []),
      ...items.flatMap((item, at) => [item, ...(behind.get(at) ?? [])]),
    ];
  }
  if (!isBag(file) || !isBag(own)) return file;
  if (rule.sameName && file.id === own.id && file.name !== own.name) return file;
  const out = new Map(Object.entries(file));
  for (const [name, held] of Object.entries(own)) {
    const here = [...path, name];
    if (out.has(name)) out.set(name, keepOwn(out.get(name), held, rule, here));
    else if (
      rule.gaps?.has(JSON.stringify(here)) ||
      harmlessEntry(name, held, rule.whole) === LEAVE
    )
      out.set(name, held);
  }
  return Object.fromEntries(out);
}

/** The same for what is stored under `key`. */
export function keepOwnText(
  key: string,
  file: string,
  own: string | null,
  gaps: string[][] = [],
  rule: Partial<Rule> = {},
): string {
  if (own == null) return file;
  try {
    const value: unknown = JSON.parse(file);
    if (!value || typeof value !== "object") return file;
    return JSON.stringify(
      keepOwn(value, JSON.parse(own), {
        whole: isWhole(key),
        gaps: new Set(gaps.map((path) => JSON.stringify(path))),
        sameName: key.startsWith("harbor.iptv.favorites."),
        ...rule,
      }),
    );
  } catch {
    // Plain text, or damaged here.
    return file;
  }
}
