const marks = new Map<string, number>();

/**
 * Sets `data-<name>` on the page until the returned function is called. The loading screen has a
 * bar of its own over the bar of the page, so the mark stays until the last one is gone.
 */
export function markRoot(name: string): () => void {
  const { dataset } = document.documentElement;
  marks.set(name, (marks.get(name) ?? 0) + 1);
  dataset[name] = "";
  return () => {
    const left = (marks.get(name) ?? 1) - 1;
    marks.set(name, left);
    if (left === 0) delete dataset[name];
  };
}
