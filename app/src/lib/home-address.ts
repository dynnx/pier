/**
 * Which hosts are this computer or the home network, for requests made by other people's code
 * (extensions). Names that only turn out to be at home once looked up are refused by the app's
 * own side, which HOME_BLOCK_HEADER asks for.
 */

/** Marks a request the app's own side may not send into the home network. Never sent to a site. */
export const HOME_BLOCK_HEADER = "X-Harbor-Block-Home-Network";

const HOME_ENDINGS = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

function isHomeV4(h: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const a = +m[1];
  const b = +m[2];
  if (a === 0 || a === 127 || a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return h === "255.255.255.255";
}

/** The eight groups of an IPv6 address as URL writes it: only hex, at most one "::". */
function v6Groups(h: string): number[] {
  const [head, tail] = h.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(gap).fill("0"), ...right].map((g) => parseInt(g, 16));
}

/** The IPv4 address inside an IPv6 one: ::a.b.c.d, ::ffff:a.b.c.d, ::ffff:0:a.b.c.d or 2002:: (6to4). */
export function embeddedV4(h: string): string | null {
  const g = v6Groups(h);
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  if (g.slice(0, 4).some((n) => n !== 0)) return null;
  const plain = g[4] === 0 && (g[5] === 0 || g[5] === 0xffff);
  return plain || (g[4] === 0xffff && g[5] === 0) ? v4(g[6], g[7]) : null;
}

/** `hostname` comes from URL, which already writes 2130706433, 0x7f.1 and capitals the ordinary way. */
export function isHomeHost(hostname: string): boolean {
  // "nas.local." with the dot is the same name as "nas.local".
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (h === "localhost" || HOME_ENDINGS.some((end) => h.endsWith(end))) return true;
  if (!h.includes(":")) return isHomeV4(h);
  // fc00::/7 and fe80::/10. Only an address has a colon here: "fdroid.org" is an ordinary site.
  if (/^(f[cd]|fe[89ab])/.test(h)) return true;
  if (h.startsWith("64:ff9b:")) return true;
  const v4 = embeddedV4(h);
  return v4 !== null && isHomeV4(v4);
}

/** The address itself is at home, so nobody was sent there. */
export function startsAtHome(url: string): boolean {
  try {
    return isHomeHost(new URL(url).hostname);
  } catch {
    return false;
  }
}
