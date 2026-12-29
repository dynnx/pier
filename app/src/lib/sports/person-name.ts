const words = (name: string): string[] =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.'’-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/** One feed writes "Kimi Antonelli", another "Andrea Kimi Antonelli". */
export function samePerson(a: string, b: string): boolean {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  if (!short.length || short.at(-1) !== long.at(-1)) return false;
  return short.length === 1 ? long.length === 1 : short.every((word) => long.includes(word));
}
