import type { CatalogSize, TestReason, TestResult, TitleResult, Verdict } from "./model";

const GOOD = 0.7;
const OKAY = 0.4;
/** Slower than this for each title and somebody is left waiting. */
const SLOW_MS = 10_000;

/** The middle one, so that a single slow title doesn't speak for the rest. */
export function usualMs(titles: TitleResult[]): number {
  const found = titles.filter((one) => one.found);
  const times = (found.length ? found : titles).map((one) => one.ms).sort((a, b) => a - b);
  return times[Math.floor((times.length - 1) / 2)] ?? 0;
}

/** The reason that came up most, or none when it simply didn't have them. */
function mostly(titles: TitleResult[]): TestReason | undefined {
  const counts = new Map<TestReason, number>();
  for (const { why } of titles) if (why) counts.set(why, (counts.get(why) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function verdictOf(
  titles: TitleResult[],
  refused: TestReason | undefined,
  catalog?: CatalogSize,
): Pick<TestResult, "verdict" | "why"> {
  if (refused === "key") return { verdict: "key", why: "key" };
  if (refused === "unsupported") return { verdict: "unsupported" };
  const found = titles.filter((one) => one.found).length;
  const missed = titles.filter((one) => !one.found);
  const why = refused ?? mostly(missed);
  if (!found) {
    if (!titles.length && catalog?.titles) return { verdict: "good" };
    return { verdict: "none", why: why ?? "empty" };
  }
  const share = found / titles.length;
  if (share < OKAY) return { verdict: "weak", why };
  if (share < GOOD) return { verdict: "okay", why };
  return usualMs(titles) > SLOW_MS
    ? { verdict: "okay", why: "slow" }
    : { verdict: "good", ...(refused ? { why: refused } : {}) };
}

const ORDER: Record<Verdict, number> = {
  good: 0,
  okay: 1,
  weak: 2,
  none: 4,
  key: 3,
  unsupported: 6,
};

/** Best first: by verdict, then by how much was found, then by how fast. Untested ones stay last. */
export function betterFirst(a: TestResult | undefined, b: TestResult | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const share = (one: TestResult) =>
    one.titles.length ? one.titles.filter((title) => title.found).length / one.titles.length : 0;
  return (
    ORDER[a.verdict] - ORDER[b.verdict] ||
    share(b) - share(a) ||
    usualMs(a.titles) - usualMs(b.titles)
  );
}
