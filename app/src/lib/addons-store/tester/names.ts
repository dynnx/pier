const LONGEST = 80;
const GONE = "…";
const ADDRESS = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
/** What a setting is called when its value is nobody else's business. */
const PRIVATE = /key|token|pass|secret|auth|user|account|mail|debrid|premiumize|torbox|offcloud|login/i;

/** Long, or with a digit in it. A plain word of an address, like "movies", is no key. */
const looksLikeKey = (text: string): boolean =>
  text.length >= 20 || (text.length >= 8 && /\d|[a-z][A-Z]/.test(text));

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The settings in a piece of an address: as JSON, as Base64 of that, or as "name=value|name=value". */
function collect(text: string, name: string, keys: Set<string>, depth = 0): void {
  if (text.length < 3 || depth > 4) return;
  if (name && PRIVATE.test(name) ? text.length >= 4 : looksLikeKey(text)) keys.add(text);
  const plain = decoded(text);
  if (plain !== text) collect(plain, name, keys, depth + 1);
  if (/^[{["]/.test(plain)) {
    try {
      walk(JSON.parse(plain), name, keys, depth + 1);
      return;
    } catch {
      // Not JSON after all.
    }
  }
  if (/^[\w+/-]{16,}={0,2}$/.test(plain)) {
    try {
      const inside = atob(plain.replace(/-/g, "+").replace(/_/g, "/"));
      if (/^[\x20-\x7e]+$/.test(inside)) collect(inside, name, keys, depth + 1);
    } catch {
      // Not Base64 after all.
    }
  }
  const parts = plain.split(/[|,;&]/);
  for (const part of parts) {
    const at = part.search(/[=:]/);
    if (at > 0 && at < part.length - 1)
      collect(part.slice(at + 1), part.slice(0, at), keys, depth + 1);
    else if (parts.length > 1) collect(part, name, keys, depth + 1);
  }
}

function walk(value: unknown, name: string, keys: Set<string>, depth: number): void {
  if (typeof value === "string" || typeof value === "number")
    collect(String(value), name, keys, depth);
  else if (value && typeof value === "object" && depth < 8)
    for (const [key, one] of Object.entries(value))
      walk(one, Array.isArray(value) ? name : key, keys, depth + 1);
}

function keysOf(address: string): RegExp | null {
  const keys = new Set<string>();
  try {
    const url = new URL(address);
    if (url.password) keys.add(url.password).add(decoded(url.password));
    if (url.username) collect(url.username, "user", keys);
    for (const part of url.pathname.split("/"))
      if (part !== "manifest.json") collect(part, "", keys);
    for (const [name, value] of url.searchParams) collect(value, name, keys);
  } catch {
    // No address, so nothing in it to hide.
  }
  if (!keys.size) return null;
  const longestFirst = [...keys].sort((a, b) => b.length - a.length);
  return new RegExp(
    longestFirst.map((key) => key.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&")).join("|"),
    "gi",
  );
}

/**
 * Makes the names an add-on gives its titles fit to be shown and kept: short, on one line, and
 * without the keys that stand in the add-on's own address. Undefined for what is no name.
 */
export function tidyNames(address = ""): (name: unknown) => string | undefined {
  const keys = keysOf(address);
  return (name) => {
    if (typeof name !== "string" && typeof name !== "number") return undefined;
    let text = String(name).replace(ADDRESS, GONE);
    if (keys) text = text.replace(keys, GONE);
    text = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
    if (text.length > LONGEST) text = `${text.slice(0, LONGEST - 1).trimEnd()}…`;
    // Half of an emoji, from the cut or from the add-on itself.
    return text.replace(/\p{Cs}/gu, "") || undefined;
  };
}
