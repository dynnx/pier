import { URL_SECRET_PLACEHOLDER as HIDDEN } from "@/lib/iptv/url-credentials";

// Addresses in an extension, without a sign-in in them. A key in the path or after # can't be told
// from the rest of the address and stays.

const SECRET_NAME = /key|token|auth|secret|pass|pwd|jwt|signature|sig$|^user(?:name)?$/i;
/** The words of a name: `searchKeyword` has two, and so has `addonKey`, which is no donkey. */
const WORD = /[Kk]eyWords?(?![a-z])|[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g;
/** Ordinary words with one of those in them, each as a whole. */
const OTHER_WORD =
  /^(?:key(?:word|board|note|frame)s?|authors?(?:ids?|names?)?|authorit(?:y|ies)|authentic|(?:mon|tur|hoc|joc|don|whis)keys?|compass|bypass|(?:cli|cro|ma)pw|pass(?:ports?|ages?|engers?|ive|ions?))$/i;
/** Where something is still to be filled in, such as what is searched for. */
const BLANK = /^(?:%[sd]|(?:\$?\{|%7b){1,2}[\w.-]{0,30}(?:\}|%7d){1,2})$/i;
/** What an address can be in. Elsewhere `me:pw@site` is just text. */
const ADDRESS_FIELD =
  /(?:ur[li]|link|href|icon|image|img|logo|poster|banner|cover|thumb|host|site|domain|server|address|repo|endpoint|api|src|manifest|homepage|proxy|mirror)s?$/i;
const SCHEME = "[a-z][a-z0-9+.-]{0,30}:\\/\\/";
const WHOLE = new RegExp(`^(?:${SCHEME}|\\/\\/)`, "i");
/** `me:pw@site.org/a` or `site.org/a?key=b`, when that is all there is. */
const BARE = /^(?:[^\s/?#]*@)?[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?#]|$)/;
const INSIDE = new RegExp(`${SCHEME}[^\\s"'<>]+`, "gi");
const LOGIN = new RegExp(`(${SCHEME})([^/]*)@`, "gi");
const MAYBE = /[:/?=@]|%(?:25|2f|3a|3d|3f|40)/i;
/** Addresses in addresses, each written in the one before it. */
const DEEPEST = 4;

function isSecret(name: string): boolean {
  const rest = name.replace(WORD, (word) => (OTHER_WORD.test(word) ? " " : word));
  // `pw` only at the end of a word: it is inside too many others, such as `pwa` and `stepwise`.
  return SECRET_NAME.test(rest) || (rest.match(WORD) ?? []).some((word) => /pw$/i.test(word));
}
const hide = (value: string): string => (value === "" || BLANK.test(value) ? value : HIDDEN);

function hideLogin(login: string): string {
  const colon = login.indexOf(":");
  return colon < 0 ? hide(login) : `${hide(login.slice(0, colon))}:${hide(login.slice(colon + 1))}`;
}

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** A part of an address, which can hold another address. What can't be read is left out. */
function cleanPart(part: string, depth: number): string {
  if (!MAYBE.test(part)) return part;
  const text = decoded(part);
  if (text === null || depth >= DEEPEST) return HIDDEN;
  const clean =
    text !== part && /%[0-9a-f]{2}/i.test(text) && !/[:?=@]|\/\//.test(text)
      ? cleanPart(text, depth + 1)
      : cleanIn(text, true, depth + 1);
  if (clean === text) return part;
  return text === part ? clean : encodeURIComponent(clean);
}

const cleanQuery = (query: string, depth: number): string =>
  query
    .split(/([&;])/)
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0) return pair;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const clean = isSecret(decoded(name) ?? name) ? hide(value) : cleanPart(value, depth);
      return `${name}=${clean}`;
    })
    .join("");

function cleanAddress(address: string, depth: number): string {
  const hash = address.indexOf("#");
  const before = hash < 0 ? address : address.slice(0, hash);
  const question = before.indexOf("?");
  const head = (question < 0 ? before : before.slice(0, question))
    .replace(LOGIN, (_all, scheme: string, login: string) => `${scheme}${hideLogin(login)}@`)
    .replace(
      /^(\/\/)([^/]*)@/,
      (_all, start: string, login: string) => `${start}${hideLogin(login)}@`,
    )
    // Without anything in front. A plain mail address has no password and no path.
    .replace(/^(?!mailto:)([^/\s]*)@(?=[^/]*(\/?))/i, (all, login: string, path: string) =>
      login.includes(":") || path ? `${hideLogin(login)}@` : all,
    )
    .replace(/;([^;=/]*)=([^;/]*)/g, (all, name: string, value: string) =>
      isSecret(decoded(name) ?? name) ? `;${name}=${hide(value)}` : all,
    )
    .replace(/(?<![^/])[^/]*?%3a(?:%2f|\/){2}[^/]*/gi, (part) => cleanPart(part, depth));
  const query = question < 0 ? "" : `?${cleanQuery(before.slice(question + 1), depth)}`;
  return `${head}${query}${hash < 0 ? "" : address.slice(hash)}`;
}

function cleanIn(text: string, address: boolean, depth: number): string {
  const start = /^\s*/.exec(text)![0];
  const rest = text.slice(start.length);
  const isAddress = address
    ? !/^data:/i.test(rest)
    : !/\s/.test(rest.trimEnd()) && (WHOLE.test(rest) || BARE.test(rest));
  let clean = rest;
  if (isAddress)
    clean =
      depth > 0 && !/[?@]|\/\//.test(rest) ? cleanQuery(rest, depth) : cleanAddress(rest, depth);
  return start + clean.replace(INSIDE, (one) => cleanAddress(one, depth));
}

/** The text without a sign-in in any address in it. `field` is what the text is called. */
export const cleanText = (text: string, field = ""): string =>
  cleanIn(text, ADDRESS_FIELD.test(field), 0);

/** The same for all that is in an extension or a repository. Its code stays as it is. */
export function cleanAddresses(value: unknown, code: string, field = ""): unknown {
  if (typeof value === "string") return cleanText(value, field);
  if (Array.isArray(value)) return value.map((one) => cleanAddresses(one, code, field));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, one]) => [
      name,
      name === code && typeof one === "string" ? one : cleanAddresses(one, code, name),
    ]),
  );
}
