/** Where a card would stand in the scroller, or null if this list doesn't hold it. */
type AnchorFinder = (anchor: string) => number | null;

const finders = new WeakMap<Element, Set<AnchorFinder>>();
const waiting = new WeakMap<Element, Set<() => void>>();

/** A long list only builds the cards near the screen. This lets a page find one that isn't built yet. */
export function registerAnchorFinder(scroller: Element, find: AnchorFinder): () => void {
  let set = finders.get(scroller);
  if (!set) finders.set(scroller, (set = new Set()));
  if (!set.has(find)) {
    set.add(find);
    for (const tell of waiting.get(scroller) ?? []) tell();
  }
  return () => {
    set.delete(find);
  };
}

/** A page that opens at a saved place can be there before its list. This tells it when a list joins. */
export function onAnchorFinder(scroller: Element, tell: () => void): () => void {
  let set = waiting.get(scroller);
  if (!set) waiting.set(scroller, (set = new Set()));
  set.add(tell);
  return () => {
    set.delete(tell);
  };
}

export function findAnchorOffset(scroller: Element, anchor: string): number | null {
  for (const find of finders.get(scroller) ?? []) {
    const offset = find(anchor);
    if (offset !== null) return offset;
  }
  return null;
}
