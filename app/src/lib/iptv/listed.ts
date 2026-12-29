/** Addresses of channels opened from a list the person added, the latest last. */
const listed = new Set<string>();

export function noteListed(url: string): void {
  listed.delete(url);
  listed.add(url);
  if (listed.size > 50) listed.delete(listed.values().next().value!);
}

/** An add-on can call its video live too, so only this tells a channel from a list. */
export function isListed(url: string): boolean {
  return listed.has(url);
}
