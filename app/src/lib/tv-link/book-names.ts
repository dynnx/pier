// The names every app gives a book in the sync files: tools/parity/KEYS.md, "books".

const MAX_NAME = 200;
const NUMBER = /^[1-9]\d{0,11}$/;
const SECRET = /(?:^|[?&#;])[^=&]*(?:key|token|auth|pass|secret|session|sig)[^=&]*=/i;

export type BookPlace = { p: number; at: number };

function safePath(path: string): boolean {
  let plain = path;
  try {
    plain = decodeURIComponent(path);
  } catch {
    // Not encoded text; it is judged as it stands.
  }
  return [path, plain].every(
    (text) =>
      text !== "" &&
      // eslint-disable-next-line no-control-regex
      !/[|\u0000-\u001f\u007f]/.test(text) &&
      !text.startsWith("//") &&
      !text.includes("://") &&
      !SECRET.test(text),
  );
}

function named(from: string, item: string, plugin: string): string | null {
  switch (from) {
    case "gutenberg":
    case "unglue":
    case "anilist":
      return NUMBER.test(item) ? `${from}:${item}` : null;
    case "archive":
      return /^[A-Za-z0-9][\w.-]*$/.test(item) ? `archive:${item}` : null;
    case "openlibrary": {
      const work = item.replace(/^\/works\//, "");
      return /^OL[1-9]\d*W$/.test(work) ? `openlibrary:${work}` : null;
    }
    case "ln":
      return /^[\w.-]+$/.test(plugin) && safePath(item) ? `ln:${plugin}:${item}` : null;
    default:
      return null;
  }
}

/** The shared name of a book, or null when it stays on this device. */
export function bookName(from: string, item: string, plugin = ""): string | null {
  const name = named(from, item, plugin);
  return name && name.length <= MAX_NAME ? name : null;
}

/** Which place in a book holds: the newer one, but never back to the start by itself. */
export function joinPlace(held: BookPlace | null, incoming: BookPlace): BookPlace | null {
  const { p, at } = incoming;
  if (!(p > 0 && p <= 1) || (held && at <= held.at)) return held;
  return { p, at };
}
