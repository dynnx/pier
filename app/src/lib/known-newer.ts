type Version = {
  numbers: number[];
  before: [stage: number, count: number] | null;
  extra: string;
};

const VERSION = /^v?(\d{1,15}(?:\.\d{1,15})*)(?:[-+.]?([a-z][\w.+-]*)|(\+[\w.+-]*))?$/i;
/** What comes before a version is final, in this order. Any other word can mean anything. */
const STAGE = /^(alpha|beta|rc)[.-]?(\d{0,15})$/i;
const STAGES = ["alpha", "beta", "rc"];

function parse(value: unknown): Version | null {
  const found = VERSION.exec(String(value ?? "").trim());
  // Zero is what an extension gets that doesn't say its version.
  if (!found || Number(found[1]) === 0) return null;
  const extra = found[2] ?? found[3] ?? "";
  const stage = STAGE.exec(extra);
  return {
    numbers: found[1].split(".").map(Number),
    before: stage && [STAGES.indexOf(stage[1].toLowerCase()), Number(stage[2])],
    extra,
  };
}

/** Only true when both versions can be read and there is no doubt which one is newer. */
export function knownNewer(offered: unknown, held: unknown): boolean {
  const a = parse(offered);
  const b = parse(held);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.numbers.length, b.numbers.length); i++) {
    const more = (a.numbers[i] ?? 0) - (b.numbers[i] ?? 0);
    if (more) return more > 0;
  }
  if (!b.before) return false;
  if (!a.before) return a.extra === "";
  return (a.before[0] - b.before[0] || a.before[1] - b.before[1]) > 0;
}
