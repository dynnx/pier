import { activeScopedProfileId, isNuvioProviderActive } from "@/lib/active-profile-id";
import { childIsOpen } from "@/lib/child-open";
import { buildAffinity } from "@/lib/discover/affinity";

/** When these lists stopped being one for everybody; own-key.ts has the rest. */
export const SPLIT_KEY = "harbor.taste.split-at.v1";
const PEOPLE_KEY = "harbor.profiles.v1";
const BLOCKED = "harbor.feed.blocked";
const VOTES = "harbor.feed-prefs.v2";
const SKIPPED = "harbor.feed.skipped";
const TASTE = "harbor.discover.v1";
/** As many as the store keeps. */
const MAX_EVENTS = 500;

/** Each list, what it is with nothing in it, and the name it had before. */
const LISTS: Array<[base: string, empty: string, older?: string]> = [
  [VOTES, '{"votes":{},"updatedAt":0}', "harbor.feed-prefs.v1"],
  [SKIPPED, "{}"],
  [BLOCKED, "[]"],
  [TASTE, '{"events":[]}'],
];

type Texts = Record<string, string>;
export type Person = {
  id: string;
  name?: string;
  isPrimary?: boolean;
  createdAt?: number;
  kid?: unknown;
};
/** One device, or a file: who is there, since when each has their own lists, and what is kept. */
type World = { people: Person[]; split: number; get: (key: string) => string | null | undefined };

const NUVIO: Person[] = [1, 2, 3, 4, 5, 6].map((slot) => ({ id: `nuvio-${slot}` }));
const isNuvio = (id: string) => id.startsWith("nuvio-");

/** Who is here, for a backup that has these lists but not the profiles. The names are for the question before a restore. */
export const whoShares = (): Person[] | undefined => {
  const people = peopleIn(localStorage.getItem(PEOPLE_KEY));
  if (people.length === 0) return undefined;
  return people.map(({ id, name, isPrimary, createdAt, kid }) => ({
    id,
    name,
    isPrimary,
    createdAt,
    ...(kid ? { kid: true } : {}),
  }));
};

/** The same out of a file, where anything can be in it. */
export const whoShared = (value: unknown): Person[] | undefined =>
  Array.isArray(value)
    ? value.filter((person) => typeof person?.id === "string").slice(0, 200)
    : undefined;

function peopleIn(roster: string | null | undefined): Person[] {
  try {
    const { profiles } = JSON.parse(roster ?? "null") as { profiles?: unknown };
    return (Array.isArray(profiles) ? (profiles as Person[]) : []).filter(
      (person) => typeof person?.id === "string",
    );
  } catch {
    return [];
  }
}

/** What can't be read says nothing about anybody. */
function readable(text: string | null | undefined): string | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return value && typeof value === "object" ? text! : null;
  } catch {
    return null;
  }
}

function isFirst({ people }: World, id: string): boolean {
  if (id === "default" || id === "nuvio-1") return true;
  const first = people.find((person) => person.isPrimary) ?? people[0];
  return first?.id === id || people.some((person) => person.id === id && person.isPrimary);
}

/** Whether somebody without a list of their own goes on from the shared one, as own-key.ts has it. */
function sharesIn(world: World, id: string): boolean {
  if (isNuvio(id) || isFirst(world, id)) return true;
  const made = world.people.find((person) => person.id === id)?.createdAt;
  return typeof made !== "number" || made <= world.split;
}

function sharedIn(world: World, [base, , older]: (typeof LISTS)[number]): string | null {
  return readable(world.get(base)) ?? (older ? readable(world.get(older)) : null);
}

/** What somebody sees there: their own list, or the one they go on from. */
function seenIn(world: World, list: (typeof LISTS)[number], id: string): string | null {
  const own = world.get(`${list[0]}.${id}`);
  if (own != null) return readable(own);
  if (!sharesIn(world, id)) return null;
  const early = isFirst(world, id) ? readable(world.get(`${list[0]}.default`)) : null;
  return early ?? sharedIn(world, list);
}

/** Nothing that is "Not interested" in either of the two is shown again. */
function bothBlocked(mine: string | null, theirs: string | null): string | null {
  if (!mine || !theirs) return mine ?? theirs;
  const [here, there] = [mine, theirs].map((text) => JSON.parse(text) as unknown);
  if (!Array.isArray(here) || !Array.isArray(there)) return Array.isArray(there) ? theirs : mine;
  return JSON.stringify([...new Set([...here, ...there])]);
}

type Votes = { votes?: Record<string, unknown>; updatedAt?: number };
type Taste = { events?: { id: string; ts: number }[] };

/** What is in one of these lists, by title or by what was done. */
function thingsIn(base: string, text: string | null): string[] {
  const value: unknown = JSON.parse(text ?? "null");
  if (!value) return [];
  if (Array.isArray(value)) return value.map(String);
  if (base === TASTE) return ((value as Taste).events ?? []).map((event) => JSON.stringify(event));
  return Object.keys((base === VOTES ? (value as Votes).votes : value) ?? {});
}

/** Both together. Where the two say something about one title, it stays as it is here. */
function added(base: string, mine: string | null, theirs: string | null): string | null {
  if (base === BLOCKED) return bothBlocked(mine, theirs);
  if (!mine || !theirs) return mine ?? theirs;
  const known = new Set(thingsIn(base, mine));
  if (thingsIn(base, theirs).every((one) => known.has(one))) return mine;
  const [here, there] = [mine, theirs].map((text) => JSON.parse(text));
  if (base === SKIPPED) return JSON.stringify({ ...there, ...here });
  if (base === VOTES) {
    const ts = (there as Votes).updatedAt ?? 0;
    const more = Object.entries((there as Votes).votes ?? {}).map(([id, vote]) => [
      id,
      typeof vote === "string" ? { vote, ts } : vote,
    ]);
    return JSON.stringify({ ...here, votes: { ...Object.fromEntries(more), ...here.votes } });
  }
  const own = (here as Taste).events ?? [];
  const room = Math.max(0, MAX_EVENTS - own.length);
  const more = ((there as Taste).events ?? []).filter((one) => !known.has(JSON.stringify(one)));
  const events = [...own, ...(room > 0 ? more.slice(-room) : [])].sort((a, b) => a.ts - b.ts);
  return JSON.stringify({ events, affinity: buildAffinity(events as never, Date.now()) });
}

/**
 * What a restore writes for these lists, null for what it must not write. Everybody gets their own
 * list by name: in the file and here other people can go on from the shared list, and since another
 * day. So this device keeps its own shared list and day, and nobody gets what was another person's.
 *
 * `file` is what the file has, for the people of this device. `roster` is the list of people in the
 * file, if there is one, and `after` the one there will be. `add` means that nobody in the file is
 * known here; `only` is then the one person it is of, whose lists go to who is `open`. `shared` is
 * who was there in a file without the list of people. Older files don't say, and then it is
 * everybody here who goes on from the shared list.
 *
 * In a file without the people, what isn't known to be somebody's own is only added to what they
 * have, and a child gets nothing of it that may be a grown-up's. `leftOut` hears which of it
 * stays out: the taste, also that of an older file, or one of the lists.
 */
export function ownListsFrom(
  file: Texts,
  roster: string | undefined,
  after: string | null,
  places: { open: string; only: string | null; add: boolean } | null,
  shared?: Person[],
  leftOut: (part: "taste" | "lists") => void = () => {},
): Record<string, string | null> {
  const own = (key: string) => localStorage.getItem(key);
  const splitHere = Number(own(SPLIT_KEY)) || Infinity;
  const known = roster != null ? peopleIn(roster) : shared;
  const here: World = { people: peopleIn(own(PEOPLE_KEY)), split: splitHere, get: own };
  const there: World = {
    people: known ?? here.people,
    split: Number(file[SPLIT_KEY]) || (known ? Infinity : splitHere),
    get: (key) => file[key],
  };
  const out: Record<string, string | null> = { [SPLIT_KEY]: null };
  const later: World = {
    people: peopleIn(after),
    split: splitHere,
    get: (key) => out[key] ?? own(key),
  };
  const inFile = new Set(known?.map(({ id }) => id));
  const nuvioHere = isNuvioProviderActive();
  const nuvioUsed =
    nuvioHere ||
    ["harbor.nuvio.state", "harbor.nuvio.state.v1"].some((key) => (file[key] ?? own(key)) != null);
  const nuvio = roster != null ? NUVIO : nuvioHere ? [{ id: activeScopedProfileId() }] : [];
  const everybody = later.people.length > 0 ? later.people : [{ id: "default" }];

  /** Nobody of the file is here. Then it is for who is open. */
  const strangers =
    roster == null && (shared ? !here.people.some(({ id }) => inFile.has(id)) : places?.add);
  const givers = shared?.filter(({ id }) => !places?.only || id === places.only) ?? [];
  const fromChild = strangers && givers.length > 0 && givers.every((person) => person.kid);
  const isChild = (id: string) =>
    isNuvio(id)
      ? id === activeScopedProfileId() && childIsOpen()
      : here.people.some((person) => person.id === id && person.kid);

  const named = (list: (typeof LISTS)[number], id: string) => readable(file[`${list[0]}.${id}`]);
  const theirs = (list: (typeof LISTS)[number], id: string): string | null => {
    if (isNuvio(id) || inFile.has(id)) return seenIn(there, list, id);
    if (strangers && (known || places?.only)) {
      if (id !== places?.open) return null;
      if (named(list, id)) return named(list, id);
      return places.only ? seenIn(there, list, places.only) : sharedIn(there, list);
    }
    return known ? named(list, id) : seenIn(there, list, id);
  };
  /** Whether it is what this person had themselves, as far as the file says. */
  const isTheirs = (list: (typeof LISTS)[number], id: string) =>
    roster != null || inFile.has(id) || (named(list, id) != null && (isNuvio(id) || !strangers));
  const mine = (list: (typeof LISTS)[number], id: string): string | null => {
    if (isNuvio(id) || here.people.some((person) => person.id === id))
      return seenIn(here, list, id);
    // Before there were profiles, or with only the one a new device starts with, that was them.
    const [alone] = here.people;
    if (!isFirst(later, id) || here.people.length > 1) return null;
    if (alone && later.people.some((person) => person.id === alone.id)) return null;
    return seenIn(here, list, alone?.id ?? "default");
  };

  for (const list of LISTS) {
    const [base, empty, older] = list;
    // Read before anything is written, since `later` looks at what is.
    const wanted = [...everybody, ...nuvio].map(({ id }) => {
      const [held, from] = [mine(list, id), theirs(list, id)];
      const has = (text: string | null) => thingsIn(base, text).length > 0;
      let text: string | null;
      if (isTheirs(list, id)) text = base === BLOCKED ? bothBlocked(held, from) : (from ?? held);
      else {
        const all = added(base, held, from);
        // The taste of an older file is of nobody knows whom.
        const old = !shared && base === TASTE && has(readable(own(`${base}.${id}`)));
        const stays = old || (isChild(id) && !fromChild);
        text = stays ? held : all;
        if (stays && all !== held && has(from)) leftOut(base === TASTE ? "taste" : "lists");
      }
      return { id, text };
    });
    const theirShared = sharedIn(there, list);
    out[base] = sharedIn(here, list) === null ? theirShared : null;
    if (older) out[older] = null;
    if (later.people.length > 0) out[`${base}.default`] = null;
    for (const { id, text } of wanted) {
      const key = `${base}.${id}`;
      out[key] = null;
      if (seenIn(later, list, id) === text) continue;
      if (text !== null) {
        if (!isNuvio(id) || nuvioUsed || own(key) != null || file[key] != null) out[key] = text;
      } else if (!isNuvio(id)) out[key] = empty;
    }
  }
  return out;
}
