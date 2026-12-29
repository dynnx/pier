// Stands in for the browser's localStorage. The app reads from memory, and every change goes to
// the server, one name at a time, so any browser that signs in has the same Harbor.
import { isRestoredKept } from "@/lib/restored-roster";
import { callServer } from "./info";
import { mergeText } from "./merge";

export type Items = Record<string, [rev: number, value: string]>;
export type Change = { name: string; rev: number; value: string | null };
type Result =
  | { ok: true; rev: number }
  | { ok: false; rev: number; value: string | null }
  | { error: string };

const SAVE_AFTER_MS = 300;
/** What the server refused (its disk is full, say) is tried again, less often each time. */
const REFUSED_MS = 60_000;
const REFUSED_MAX_MS = 30 * 60_000;
/** The server itself waits up to two minutes for what a page sends. */
const SEND_MAX_MS = 130_000;
/** A page that closes may only send this much. */
const CLOSING_LIMIT = 60_000;

/**
 * These say which device this is, or only save a download, so each browser keeps its own. So does
 * the mark of a restore that isn't over: only the browser that began it holds the backup.
 */
const OWN =
  /^harbor\.(together\.clientId|listen-together\.clientId|theme-client-id|tvlink\.(identity\.v1|id|on)$|nuvio\.sync_client_id|lan\.hosttrust|startup|plex-auth\.device|retro\.active-session)|^harbor\.(?!nuvio)[\w.-]*cache|^pier\.restore\.open\.v1$/i;
/** The app keeps these in memory and writes them whole, so an old copy can come back later. */
const HELD = /^harbor\.(settings|secrets)/;
const PROFILES = "harbor.profiles.v1";
/** Changes the server did not get before the sign-in ended, in this tab only. */
const UNSENT = "harbor.server.unsent";
const UNSENT_KEPT_MS = 24 * 3_600_000;
/** Never lies about in a browser that is signed out. */
const PRIVATE = /secret|token|key|auth|session|pass|pin\b|playlist|addon|debrid|cred|account|stremio|nuvio|trakt|simkl|anilist|mal\b|tvlink|vault|github|cloud/i;
type Unsent = { at: number; items: { name: string; base: string | null; value: string | null }[] };
const ACTIVE = "harbor.server.active-profile";

/** Every save of the settings carries its time, which alone is no change. */
const unstamped = (value: string | null) => value?.replace(/"_savedAt":\d+,?/, "") ?? null;

type Saved = { rev: number; value: string | null };

export class ServerStorage {
  private own: Storage;
  private page: string;
  private values = new Map<string, string>();
  /** What the server has, as far as this page knows. */
  private saved = new Map<string, Saved>();
  /** Values the app may still hold in memory while the server has a newer one. */
  private before = new Map<string, string | null>();
  private waiting = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  /** Ends the save under way. */
  private stuck: AbortController | null = null;
  /** Counts how often the line came back, so an older read of everything gives up. */
  private round = 0;
  private fails = 0;
  private refused = new Set<string>();
  /** Why each name was refused, until it is saved, also while it is being tried again. */
  private unsaved = new Map<string, string>();
  private refusals = 0;
  private refusedTimer: ReturnType<typeof setTimeout> | undefined;
  /** Every change up to here arrived. Something missed in between keeps it back. */
  rev = 0;
  /** The newest change seen, and the ones after a gap. */
  newest = 0;
  private ahead = new Set<number>();
  /** The page is going away, so there is no time to wait for more changes. */
  closing = false;
  /** Settings changed in another browser since this page loaded them. */
  settingsMoved = false;
  onTrouble: (text: string | null) => void = () => {};
  onChange: (name: string, old: string | null, value: string | null) => void = () => {};

  constructor(own: Storage, page: string) {
    this.own = own;
    this.page = page;
  }

  fill(rev: number, items: Items): void {
    this.reach(rev);
    for (const [name, [itemRev, value]] of Object.entries(items)) {
      this.saved.set(name, { rev: itemRev, value });
      this.values.set(name, this.local(name, value));
    }
  }

  /**
   * Reads everything again after the connection was gone for a while. `back` says that the server is
   * on an older copy than this page saw, as after its owner put a backup back.
   */
  refill(rev: number, items: Items, back = false): void {
    for (const [name, saved] of this.saved)
      if (!(name in items) && saved.value !== null) this.remote({ name, rev, value: null }, back);
    for (const [name, [itemRev, value]] of Object.entries(items))
      this.remote({ name, rev: itemRev, value }, back);
    if (back) {
      this.rev = rev;
      this.newest = rev;
      this.ahead.clear();
    } else this.reach(rev);
  }

  /**
   * The line to the server is back and the server is at `rev`. Reads what was missed until that
   * worked, or until the line came back once more.
   */
  async catchUp(rev: number, read: () => Promise<{ rev: number; items: Items }>): Promise<void> {
    const round = (this.round += 1);
    // A save from before may hang on the old line. Sent again it does no harm.
    this.stuck?.abort();
    for (let wait = 1000; !this.upToDate(rev); wait = Math.min(30_000, wait * 2)) {
      const had = this.newest;
      const now = await read().catch(() => null);
      if (round !== this.round) return;
      if (now) return this.refill(now.rev, now.items, now.rev < had);
      await new Promise((done) => setTimeout(done, wait));
      if (round !== this.round) return;
    }
  }

  /** Everything up to `rev` is here. */
  private reach(rev: number): void {
    this.rev = Math.max(this.rev, rev);
    this.newest = Math.max(this.newest, rev);
    for (const one of this.ahead) if (one <= this.rev) this.ahead.delete(one);
    while (this.ahead.delete(this.rev + 1)) this.rev += 1;
  }

  /** One change is here, perhaps not the ones before it. */
  private saw(rev: number): void {
    if (rev <= this.rev) return;
    this.ahead.add(rev);
    this.newest = Math.max(this.newest, rev);
    while (this.ahead.delete(this.rev + 1)) this.rev += 1;
  }

  /** True when the server is where this page is, so nothing has to be read again. */
  upToDate(rev: number): boolean {
    return rev === this.rev && rev === this.newest;
  }

  /** `certain` takes an older revision too, because the server just said this is what it has. */
  remote({ name, rev, value }: Change, certain = false): void {
    this.saw(rev);
    const known = this.saved.get(name);
    if (known && known.rev >= rev && !certain) return;
    const old = this.values.get(name) ?? null;
    const base = known?.value ?? null;
    const next = value === null ? null : this.local(name, value);
    this.saved.set(name, { rev, value });
    if (base === value) return;
    const mine =
      this.waiting.has(name) || this.refused.has(name) ? mergeText(base, old, next) : next;
    if (!this.before.has(name)) this.before.set(name, old);
    this.put(name, mine);
    if (HELD.test(name) && unstamped(mine) !== unstamped(old)) this.settingsMoved = true;
    if (mine !== old) this.onChange(name, old, mine);
  }

  get(name: string): string | null {
    if (OWN.test(name)) return this.own.getItem(name);
    if (!HELD.test(name)) this.before.delete(name);
    return this.values.get(name) ?? null;
  }

  set(name: string, value: string | null): void {
    if (OWN.test(name)) {
      if (value === null) this.own.removeItem(name);
      else this.own.setItem(name, value);
      return;
    }
    let next = value;
    if (this.before.has(name)) {
      next = mergeText(this.before.get(name) ?? null, value, this.values.get(name) ?? null);
      if (next === value) this.before.delete(name);
      else this.before.set(name, value);
    }
    if (next === (this.values.get(name) ?? null)) return;
    if (name === PROFILES && next !== null) this.noteActive(next);
    this.put(name, next);
    this.refused.delete(name);
    this.waiting.add(name);
    // Removing something can make the room the others need.
    if (next === null) this.askAgain();
    if (this.closing) this.flush([name]);
    else this.plan(SAVE_AFTER_MS);
  }

  /** Each name once: the browser throws on a list with one twice, and then Pier does not start. */
  names(): string[] {
    const own: string[] = [];
    for (let i = 0; i < this.own.length; i += 1) {
      const name = this.own.key(i);
      if (name && OWN.test(name)) own.push(name);
    }
    return [...[...this.values.keys()].filter((name) => !OWN.test(name)), ...own];
  }

  private put(name: string, value: string | null): void {
    if (value === null) this.values.delete(name);
    else this.values.set(name, value);
  }

  /** Who is watching is up to each browser: the TV room and the kitchen can differ. */
  private local(name: string, value: string): string {
    if (name !== PROFILES) return value;
    const active = this.own.getItem(ACTIVE);
    if (!active) return value;
    try {
      const state = JSON.parse(value);
      if (!state.profiles?.some((p: { id?: string }) => p.id === active)) return value;
      return JSON.stringify({ ...state, activeId: active });
    } catch {
      return value;
    }
  }

  private noteActive(value: string): void {
    try {
      const active = JSON.parse(value).activeId;
      if (typeof active === "string") this.own.setItem(ACTIVE, active);
    } catch {
      /* the next write has it */
    }
  }

  private plan(ms: number): void {
    if (this.timer !== undefined || this.sending) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.save();
    }, ms);
  }

  private askAgain(): void {
    clearTimeout(this.refusedTimer);
    this.refusedTimer = undefined;
    for (const name of this.refused) this.waiting.add(name);
    this.refused.clear();
  }

  private planRefused(): void {
    if (!this.refused.size) {
      if (!this.waiting.size) this.refusals = 0;
      return;
    }
    if (this.refusedTimer !== undefined) return;
    const wait = Math.min(REFUSED_MAX_MS, REFUSED_MS * 2 ** this.refusals);
    this.refusals += 1;
    this.refusedTimer = setTimeout(() => {
      this.askAgain();
      this.plan(0);
    }, wait);
  }

  /** Sends what is waiting. Resolves when the server has it, or when it could not be reached. */
  async save(): Promise<void> {
    if (this.sending) return this.sending;
    if (!this.waiting.size) return;
    this.sending = this.send().finally(() => {
      this.sending = null;
      if (this.waiting.size) this.plan(this.fails ? Math.min(30_000, 1000 * 2 ** this.fails) : 0);
    });
    return this.sending;
  }

  private writes(names: string[]) {
    return names.map((name) => ({
      name,
      value: this.values.get(name) ?? null,
      base: this.saved.get(name)?.rev ?? 0,
    }));
  }

  private async send(): Promise<void> {
    const writes = this.writes([...this.waiting].slice(0, 500));
    let results: Result[];
    // Without an end, one save that hangs would hold back every later one.
    const stuck = new AbortController();
    const timer = setTimeout(() => stuck.abort(), SEND_MAX_MS);
    this.stuck = stuck;
    try {
      ({ results } = await callServer<{ results: Result[] }>(
        "/api/store",
        { from: this.page, writes },
        { signal: stuck.signal },
      ));
    } catch {
      this.fails += 1;
      if (this.fails > 1) this.onTrouble("The server can't be reached. Changes are not saved yet.");
      return;
    } finally {
      clearTimeout(timer);
      this.stuck = null;
    }
    this.fails = 0;
    writes.forEach(({ name, value, base }, i) => {
      const result = results[i];
      if ("error" in result) {
        this.waiting.delete(name);
        this.refused.add(name);
        this.unsaved.set(name, result.error);
        return;
      }
      if (result.ok) {
        const known = this.saved.get(name);
        if (!known || known.rev < result.rev) this.saved.set(name, { rev: result.rev, value });
        this.saw(result.rev);
        this.unsaved.delete(name);
        if ((this.values.get(name) ?? null) === value) this.waiting.delete(name);
        return;
      }
      // Another browser was first. Join both and send the result with the next round.
      // A lower revision than ours means an older copy of the server's data, unless something newer
      // arrived here since. Without taking it, the same write would be refused forever.
      const certain = (this.saved.get(name)?.rev ?? 0) === base;
      this.remote({ name, rev: result.rev, value: result.value }, certain);
      if ((this.values.get(name) ?? null) !== result.value) return;
      this.waiting.delete(name);
      this.unsaved.delete(name);
    });
    const why = [...this.unsaved.values()].at(-1);
    this.onTrouble(why === undefined ? null : `Not saved: ${why}`);
    this.planRefused();
  }

  /** The sign-in is over: keeps what the server did not get, for after the next one. */
  keepUnsent(tab: Storage): void {
    const items = [...new Set([...this.waiting, ...this.refused])]
      .filter((name) => !PRIVATE.test(name))
      .map((name) => ({
        name,
        base: this.saved.get(name)?.value ?? null,
        value: this.values.get(name) ?? null,
      }));
    if (!items.length) return;
    try {
      tab.setItem(UNSENT, JSON.stringify({ at: Date.now(), items } satisfies Unsent));
    } catch {
      /* no room in this tab */
    }
  }

  /** Signed in again: puts them with what the server has by now. Before the app reads anything. */
  takeUnsent(tab: Storage): void {
    const text = tab.getItem(UNSENT);
    if (!text) return;
    tab.removeItem(UNSENT);
    try {
      const { at, items } = JSON.parse(text) as Unsent;
      if (!(Date.now() - at < UNSENT_KEPT_MS)) return;
      for (const { name, base, value } of items)
        this.set(name, mergeText(base, value, this.values.get(name) ?? null));
    } catch {
      /* not ours */
    }
  }

  /** The page is closing: send what fits without waiting for an answer. */
  flush(names: string[] = [...this.waiting, ...this.refused]): void {
    let room = CLOSING_LIMIT;
    const small: object[] = [];
    const big: object[] = [];
    for (const write of this.writes(names)) {
      const size = JSON.stringify(write).length * 2;
      if (size < room) {
        room -= size;
        small.push(write);
      } else big.push(write);
    }
    for (const [writes, keepalive] of [
      [small, true],
      [big, false],
    ] as const) {
      if (!writes.length) continue;
      void window
        .fetch("/api/store", {
          method: "POST",
          headers: { "x-harbor": "1", "content-type": "application/json" },
          body: JSON.stringify({ from: this.page, writes }),
          keepalive,
        })
        .catch(() => {});
    }
  }
}

/** The object the app sees as `localStorage`. */
export function asLocalStorage(store: ServerStorage): Storage {
  const methods: Record<string, unknown> = {
    getItem: (name: string) => store.get(String(name)),
    setItem: (name: string, value: string) => {
      if (!isRestoredKept(String(name))) store.set(String(name), String(value));
    },
    removeItem: (name: string) => {
      if (!isRestoredKept(String(name))) store.set(String(name), null);
    },
    key: (index: number) => store.names()[index] ?? null,
    clear: () => store.names().forEach((name) => store.set(name, null)),
  };
  return new Proxy(Object.create(Storage.prototype) as Storage, {
    get(_target, name) {
      if (typeof name !== "string") return undefined;
      if (name === "length") return store.names().length;
      return methods[name] ?? store.get(name) ?? undefined;
    },
    set(_target, name, value) {
      if (typeof name === "string") store.set(name, String(value));
      return true;
    },
    has: (_target, name) =>
      typeof name === "string" &&
      (name in methods || name === "length" || store.get(name) !== null),
    deleteProperty(_target, name) {
      if (typeof name === "string") store.set(name, null);
      return true;
    },
    ownKeys: () => store.names(),
    getOwnPropertyDescriptor(_target, name) {
      const value = typeof name === "string" ? store.get(name) : null;
      return value === null
        ? undefined
        : { value, writable: true, enumerable: true, configurable: true };
    },
  });
}
