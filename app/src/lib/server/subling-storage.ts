import { SublingStorage, type StorageArea, type StorageChanges } from "@/lib/subling/storage";
import { callServer, harborServer, serverAway } from "./info";
import { mergeValues } from "./merge";

/** What one save says about one value: the fields that changed, or the whole new value. */
export type SublingChange = { area: SavedArea; key: string } & (
  | { set: Record<string, unknown>; drop: string[] }
  | { value: unknown }
);
type SavedArea = "local" | "sync";
type Group = { area: SavedArea; group: string; text: string };
/** What the server did not save. `big`: this value can never be saved as it is. */
type Refusal = { area: SavedArea; group: string; why: string; big: boolean };
type Answer = { rev: number; groups: Group[]; problem?: string; refused?: Refusal[] };
/** A value of a profile that is no longer open: how the server had it, and how it was here. */
type Left = { name: string; base?: string; mine?: string; why: string | null; big: boolean };
type LeftBehind = { profile: string; rev: number; values: Left[] };
export type SublingCalls = {
  load: (profile: string, since: number) => Promise<Answer>;
  save: (profile: string, since: number, changes: SublingChange[], leaving: boolean) => Promise<Answer>;
};
/** Answers Subling can ask for again (translations, dictionaries). They stay in this browser. */
export type SublingCache = {
  all: () => Promise<Map<string, string>>;
  put: (items: Map<string, string | undefined>) => void;
};

const AREAS: SavedArea[] = ["local", "sync"];
const CACHED = /^(gl\d?|glv|glf|gla|gd|fq|fam\d|yt):/;
const OLD_KEY = "harbor.subling.storage";
/** Long enough for Subling to finish changing words that it read before others came in. */
const FRESH_MS = 3000;
const MOST_ON_LEAVING = 60_000;
/** What was refused is tried again after this, and less often each time. */
const AGAIN_MS = 60_000;
const AGAIN_MAX_MS = 5 * 60_000;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const parse = (text: string | undefined): unknown => (text === undefined ? undefined : JSON.parse(text));

/** The way from one value to another, or null when they are the same. */
export function changeOf(area: SavedArea, key: string, from?: string, to?: string): SublingChange | null {
  if (from === to) return null;
  if (to === undefined) return { area, key, value: null };
  const [was, is] = [parse(from) ?? {}, parse(to)];
  if (!isFields(was) || !isFields(is)) return { area, key, value: is };
  const set = Object.entries(is).filter(([name, value]) => !same(was[name], value));
  const drop = Object.keys(was).filter((name) => !Object.hasOwn(is, name));
  if (!set.length && !drop.length && from !== undefined) return null;
  return { area, key, set: Object.fromEntries(set), drop };
}

export function activeProfile(): string {
  try {
    return JSON.parse(localStorage.getItem("harbor.profiles.v1") ?? "{}").activeId || "main";
  } catch {
    return "main";
  }
}

let opening: Promise<void> = Promise.resolve();
/** Done once the last profile's words are put away and the next read is of the profile in use. */
export const sublingProfileOpen = (): Promise<void> => opening;

/**
 * May this page sign Subling in, for the profile in use, with a sign-in from another device? One page at a
 * time: "wait" while another is at it, "no" when there is a sign-in or it was turned off.
 */
export async function sublingTurn(): Promise<"yes" | "no" | "wait"> {
  const body = { profile: activeProfile(), page: harborServer()?.page };
  return (await callServer<{ turn: "yes" | "no" | "wait" }>("/api/subling/turn", body)).turn;
}

/**
 * Subling's storage in the server version: each profile's words, cards and settings are on the
 * server. Only what changed is sent, and what another tab or device changed comes in.
 */
export class ServerSublingStorage extends SublingStorage {
  private profile = "";
  private rev = 0;
  /** What the server has, as far as this page knows. */
  private base: Record<SavedArea, Map<string, string>> = { local: new Map(), sync: new Map() };
  private dirty = new Set<string>();
  private sending = new Set<string>();
  private fresh = new Map<string, { fields: Map<string, [was: unknown, is: unknown]>; until: number }>();
  private queue: Promise<unknown> = Promise.resolve();
  private failures = 0;
  /** Why the last save failed as a whole. Its values are still in `dirty`. */
  private trouble: string | null = null;
  /** What the server refused while it saved the rest. A new change takes it out again. */
  private refused = new Map<string, { why: string; big: boolean }>();
  /** What could not be saved before another profile was chosen. */
  private left: LeftBehind[] = [];
  private againTimer: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  /** Why the last words were not saved, or null once they are. */
  onTrouble: (text: string | null) => void = () => {};
  private calls: SublingCalls;
  private cache: SublingCache;

  constructor(onChange: (area: StorageArea, changes: StorageChanges) => void, calls = serverCalls, cache = browserCache()) {
    super(onChange);
    this.calls = calls;
    this.cache = cache;
  }

  override ready(): Promise<void> {
    this.loadedOnce ??= this.start().catch((error) => {
      this.loadedOnce = null;
      throw error;
    });
    return this.loadedOnce;
  }

  private async start(): Promise<void> {
    const profile = activeProfile();
    const [answer, cached] = await Promise.all([this.calls.load(profile, 0), this.cache.all()]);
    this.profile = profile;
    this.rev = answer.rev;
    this.base = { local: new Map(), sync: new Map() };
    this.dirty.clear();
    this.refused.clear();
    this.fresh.clear();
    for (const { area, text } of answer.groups)
      for (const [key, value] of Object.entries(JSON.parse(text))) this.base[area].set(key, JSON.stringify(value));
    this.areas = { local: new Map([...cached, ...this.base.local]), sync: new Map(this.base.sync), session: new Map() };
    this.canSave = true;
    this.takeBack();
    if (!answer.groups.length) this.bringOld();
  }

  /** This profile was open before and not all of it could be saved: that is joined with what the server has. */
  private takeBack(): void {
    const back = this.left.filter((one) => one.profile === this.profile);
    this.left = this.left.filter((one) => one.profile !== this.profile);
    for (const { name, base, mine, why, big } of back.flatMap((one) => one.values)) {
      const [area, key] = split(name);
      const remote = this.areas[area].get(key);
      const joined = mergeHere(parse(base), parse(mine), parse(remote));
      const next = joined === undefined ? undefined : JSON.stringify(joined);
      if (next === remote) continue;
      if (next === undefined) this.areas[area].delete(key);
      else this.areas[area].set(key, next);
      if (big && next === mine) this.refused.set(name, { why: why ?? "", big });
      else this.dirty.add(name);
    }
    this.soon();
    this.say();
  }

  private soon(): void {
    if (this.dirty.size) this.timer ??= setTimeout(() => void this.flush(), 700);
  }

  /** One line for everything that waits. Too big a value of another profile can't be helped here. */
  private say(): void {
    const left = this.left.flatMap((one) => one.values).filter((one) => !one.big && one.why);
    const why = this.trouble ?? [...this.refused.values()].at(-1)?.why ?? left.at(-1)?.why;
    this.onTrouble(why ? `Not saved: ${why}` : null);
  }

  /** An earlier version kept everything in one piece. The first profile that opens takes it. */
  private bringOld(): void {
    const old = localStorage.getItem(OLD_KEY);
    if (!old) return;
    try {
      const saved = JSON.parse(old) as Partial<Record<SavedArea, Record<string, string>>>;
      for (const area of AREAS) this.write(area, saved[area] ?? {});
    } catch {
      return;
    }
    void this.flush().then(() => this.dirty.size || this.refused.size || localStorage.removeItem(OLD_KEY));
  }

  /** Another profile was chosen. True when Subling's pages have to start again with its words. */
  async profileChanged(): Promise<boolean> {
    if (!this.loadedOnce || activeProfile() === this.profile) return false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // In one turn: another save in between would have the words on their way when they are put away.
    const changing = this.inTurn(async () => {
      await this.save();
      const values = [...new Set([...this.dirty, ...this.refused.keys()])].flatMap((name): Left[] => {
        const [area, key] = split(name);
        const [base, mine] = [this.base[area].get(key), this.areas[area].get(key)];
        const { why = this.trouble, big = false } = this.refused.get(name) ?? {};
        return changeOf(area, key, base, mine) ? [{ name, base, mine, why, big }] : [];
      });
      if (values.length) this.left.push({ profile: this.profile, rev: this.rev, values });
      this.dirty.clear();
      this.refused.clear();
      this.trouble = null;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.planAgain();
      this.say();
      this.canSave = false;
      this.loadedOnce = null;
    });
    opening = changing.catch(() => {});
    await changing;
    return true;
  }

  override write(area: StorageArea, items: Record<string, string>): void {
    super.write(area, Object.fromEntries(Object.entries(items).map(([key, text]) => [key, this.keepFresh(area, key, text)])));
  }

  /** Subling changes a list of words by reading it, changing it and writing it back. Words that
   * came from elsewhere in between are not in what it writes, and must not go. */
  private keepFresh(area: StorageArea, key: string, text: string): string {
    const recent = this.fresh.get(`${area} ${key}`);
    if (!recent) return text;
    if (Date.now() > recent.until) {
      this.fresh.delete(`${area} ${key}`);
      return text;
    }
    const value = parse(text);
    if (!isFields(value)) return text;
    const all = new Map(Object.entries(value));
    for (const [field, [was, is]] of recent.fields) {
      if (!same(all.get(field), was)) continue;
      if (is === undefined) all.delete(field);
      else all.set(field, is);
    }
    return JSON.stringify(Object.fromEntries(all));
  }

  protected override changed(area: StorageArea, changes: StorageChanges): void {
    if (area !== "session") {
      const cached = new Map<string, string | undefined>();
      for (const key of Object.keys(changes)) {
        if (CACHED.test(key)) cached.set(key, this.areas[area].get(key));
        else {
          this.dirty.add(`${area} ${key}`);
          this.refused.delete(`${area} ${key}`);
        }
      }
      if (cached.size) this.cache.put(cached);
    }
    super.changed(area, changes);
  }

  private takeChanges(): { changes: SublingChange[]; sent: Map<string, string | undefined> } {
    const changes: SublingChange[] = [];
    const sent = new Map<string, string | undefined>();
    for (const name of this.dirty) {
      const [area, key] = split(name);
      const now = this.areas[area].get(key);
      const change = changeOf(area, key, this.base[area].get(key), now);
      sent.set(name, now);
      if (change) changes.push(change);
    }
    return { changes, sent };
  }

  override async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.inTurn(() => this.save());
  }

  private planAgain(): void {
    const waits =
      [...this.refused.values()].some(({ big }) => !big) ||
      this.left.some(({ values }) => values.some(({ big }) => !big));
    if (!waits) this.tries = 0;
    if (!waits || this.againTimer) return;
    const wait = Math.min(AGAIN_MAX_MS, AGAIN_MS * 2 ** this.tries);
    this.tries += 1;
    this.againTimer = setTimeout(() => void this.inTurn(() => this.again()), wait);
  }

  private async again(): Promise<void> {
    this.againTimer = null;
    for (const [name, { big }] of this.refused) if (!big) this.dirty.add(name);
    await this.save();
    for (const one of [...this.left]) await this.saveLeft(one).catch(() => {});
    this.planAgain();
    this.say();
  }

  private async saveLeft(one: LeftBehind): Promise<void> {
    const changes = changesOf(one.values);
    // Its profile may have been opened again meanwhile, and took it back.
    if (!changes.length || !this.left.includes(one)) return;
    try {
      const answer = await this.calls.save(one.profile, one.rev, changes, false);
      if (answer.problem && !answer.refused) throw new Error(answer.problem);
      one.values = one.values.flatMap((value) => {
        if (value.big) return [value];
        const no = refusalOf(answer, value.name);
        return no ? [{ ...value, why: no.why, big: no.big }] : [];
      });
    } catch (error) {
      if (serverAway(error)) return;
      one.values = one.values.map((value) => (value.big ? value : { ...value, why: (error as Error).message }));
      return;
    }
    if (!one.values.length) this.left = this.left.filter((other) => other !== one);
    if (this.canSave && one.profile === this.profile) this.take(await this.calls.load(this.profile, this.rev));
  }

  /** The page closes: no time to wait for anything. Sending the same change twice does no harm. */
  leave(): void {
    for (const { profile, rev, values } of this.left) {
      const changes = changesOf(values);
      if (changes.length) void this.calls.save(profile, rev, changes, true).catch(() => {});
    }
    for (const name of this.sending) this.dirty.add(name);
    for (const [name, { big }] of this.refused) if (!big) this.dirty.add(name);
    if (!this.canSave || !this.dirty.size) return;
    const { changes } = this.takeChanges();
    if (changes.length) void this.calls.save(this.profile, this.rev, changes, true).catch(() => {});
  }

  /** The server has something new, or was away for a while. */
  async news(): Promise<void> {
    if (!this.loadedOnce) return;
    await this.inTurn(async () => {
      if (this.canSave) this.take(await this.calls.load(this.profile, this.rev));
    }).catch(() => {});
  }

  private inTurn(job: () => Promise<void>): Promise<void> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }

  private async save(): Promise<void> {
    if (!this.canSave || !this.dirty.size) return;
    const { changes, sent } = this.takeChanges();
    this.sending = this.dirty;
    this.dirty = new Set();
    for (const name of this.sending) this.refused.delete(name);
    if (!changes.length) {
      this.trouble = null;
      this.say();
      return this.sending.clear();
    }
    try {
      const answer = await this.calls.save(this.profile, this.rev, changes, false);
      // They stay changed here, so they are sent again.
      if (answer.problem && !answer.refused) throw new Error(answer.problem);
      this.failures = 0;
      this.trouble = null;
      for (const [name, text] of sent) {
        const [area, key] = split(name);
        const no = refusalOf(answer, name);
        if (no) {
          if (text !== this.base[area].get(key) && !this.dirty.has(name)) this.refused.set(name, no);
        } else if (text === undefined) this.base[area].delete(key);
        else this.base[area].set(key, text);
      }
      this.take(answer);
      this.planAgain();
      this.say();
    } catch (error) {
      for (const name of this.sending) this.dirty.add(name);
      this.failures += 1;
      if (!serverAway(error)) {
        this.trouble = (error as Error).message;
        this.say();
      }
      this.timer ??= setTimeout(() => void this.flush(), Math.min(60_000, 1000 * 2 ** this.failures));
    } finally {
      this.sending = new Set();
    }
  }

  /** Puts in what others changed, and keeps what was changed here since. */
  private take(answer: Answer): void {
    this.rev = Math.max(this.rev, answer.rev);
    for (const { area, group, text } of answer.groups) {
      const theirs = JSON.parse(text) as Fields;
      const keys = new Set([...Object.keys(theirs), group, ...(group.startsWith("w:") ? [`wt:${group.slice(2)}`] : [])]);
      const changes: StorageChanges = {};
      for (const key of keys) {
        const was = this.areas[area].get(key);
        const base = this.base[area].get(key);
        const remote = key in theirs ? JSON.stringify(theirs[key]) : undefined;
        let next = remote;
        if (was !== base) {
          const merged = mergeHere(parse(base), parse(was), parse(remote));
          next = merged === undefined ? undefined : JSON.stringify(merged);
        }
        if (remote === undefined) this.base[area].delete(key);
        else this.base[area].set(key, remote);
        if (next !== remote) this.dirty.add(`${area} ${key}`);
        else this.refused.delete(`${area} ${key}`);
        if (next === was) continue;
        if (next === undefined) this.areas[area].delete(key);
        else this.areas[area].set(key, next);
        const [oldValue, newValue] = [parse(was), parse(next)];
        this.remember(`${area} ${key}`, oldValue, newValue);
        changes[key] = { ...(was === undefined ? {} : { oldValue }), ...(next === undefined ? {} : { newValue }) };
      }
      if (Object.keys(changes).length) this.onChange(area, changes);
    }
    this.soon();
  }

  private remember(name: string, was: unknown = {}, is: unknown = {}): void {
    if (!isFields(was) || !isFields(is)) return;
    const recent = this.fresh.get(name);
    const fields = recent && recent.until > Date.now() ? recent.fields : new Map();
    for (const field of new Set([...Object.keys(was), ...Object.keys(is)]))
      if (!same(was[field], is[field])) fields.set(field, [was[field], is[field]]);
    this.fresh.set(name, { fields, until: Date.now() + FRESH_MS });
  }
}

function split(name: string): [SavedArea, string] {
  const at = name.indexOf(" ");
  return [name.slice(0, at) as SavedArea, name.slice(at + 1)];
}

/** A word's status and its time are one item on the server. */
const refusalOf = (answer: Answer, name: string): Refusal | undefined => {
  const [area, key] = split(name);
  const group = key.startsWith("wt:") ? `w:${key.slice(3)}` : key;
  return answer.refused?.find((one) => one.area === area && one.group === group);
};

/** What can still be sent of the values left behind. */
const changesOf = (values: Left[]): SublingChange[] =>
  values.flatMap(({ name, base, mine, big }) => (big ? [] : (changeOf(...split(name), base, mine) ?? [])));

function mergeHere(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (mine === undefined) return undefined;
  if (theirs === undefined) return mine;
  if (isFields(mine) && isFields(theirs)) return mergeValues(isFields(base) ? base : {}, mine, theirs);
  if (Array.isArray(mine) && Array.isArray(theirs)) return mergeValues(Array.isArray(base) ? base : [], mine, theirs);
  return mine;
}

const serverCalls: SublingCalls = {
  load: (profile, since) => callServer("/api/subling/load", { profile, since }),
  save: (profile, since, changes, leaving) => {
    const body = { profile, since, changes, page: harborServer()?.page };
    const keepalive = leaving && JSON.stringify(body).length < MOST_ON_LEAVING;
    return callServer("/api/subling/save", body, { method: "POST", keepalive });
  },
};

/** One small database of this browser. Without it the answers only last as long as the page. */
function browserCache(): SublingCache {
  const open = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const asked = indexedDB.open("harbor-subling-cache", 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore("answers");
      asked.onsuccess = () => resolve(asked.result);
      asked.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return {
    all: async () => {
      const db = await open;
      const found = new Map<string, string>();
      if (!db) return found;
      return await new Promise((resolve) => {
        const asked = db.transaction("answers").objectStore("answers").openCursor();
        asked.onerror = () => resolve(found);
        asked.onsuccess = () => {
          const at = asked.result;
          if (!at) return resolve(found);
          found.set(String(at.key), at.value);
          at.continue();
        };
      });
    },
    put: (items) => {
      void open.then((db) => {
        const store = db?.transaction("answers", "readwrite").objectStore("answers");
        for (const [key, text] of items) {
          if (text === undefined) store?.delete(key);
          else store?.put(text, key);
        }
      }).catch(() => {});
    },
  };
}
