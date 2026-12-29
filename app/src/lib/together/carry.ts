// Movie night and notes from friends travel through a room inside the one message every relay, and
// every Pier that runs a room, has always passed on as it is: a drawing. Its `path` says on which
// title was drawn, and whoever is not on that title drops it. So an older Pier in the room sees
// nothing at all, and nothing new has to be put on a relay.
//
// What comes in was written by somebody else: every reader checks each field for itself. Going out,
// nothing may be in it that `simple/scrub.ts` would take out, because in here it can't see it.

const MARK = "pier1.";
const MOST_CHARS = 60_000;

export type CarryKind = "night" | "notes";
export type Carried = { kind: CarryKind; body: Record<string, unknown> };

export function carry(kind: CarryKind, body: object): string {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return `${MARK}${kind}.${btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

/** Null for a real drawing, and for anything that can't be read. */
export function carried(path: unknown): Carried | null {
  if (typeof path !== "string" || !path.startsWith(MARK) || path.length > MOST_CHARS) return null;
  const [kind, packed, ...rest] = path.slice(MARK.length).split(".");
  if ((kind !== "night" && kind !== "notes") || !packed || rest.length > 0) return null;
  try {
    const raw = atob(packed.replace(/-/g, "+").replace(/_/g, "/"));
    const body: unknown = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))),
    );
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return { kind, body: body as Record<string, unknown> };
  } catch {
    return null;
  }
}

/** Text from somebody else, on one line and without marks that turn or hide what is around it. */
export function plainText(value: unknown, most: number): string {
  if (typeof value !== "string") return "";
  const line = value
    .slice(0, most * 8)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu, "")
    // A tower of accents would reach over the lines around it.
    .replace(/(\p{M}{4})\p{M}+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return [...line].slice(0, most).join("").trim();
}
