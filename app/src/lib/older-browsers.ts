import { idsForHttp } from "@/lib/server/ids";

// The build lowers new syntax for older browsers, but not the functions they lack. A television
// that never updated its WebView, or an iPhone on an older iOS, would stop at the first one.
// Import this first, before anything that may use them.

type Lists = { prototype: object };
type Browser = {
  Array: Lists;
  String: Lists;
  Object: ObjectConstructor;
  AbortSignal: typeof AbortSignal & Lists;
  structuredClone?: typeof structuredClone;
};

function add(to: object, name: string, value: unknown): void {
  if (name in to) return;
  Object.defineProperty(to, name, { value, configurable: true, writable: true });
}

function at(this: ArrayLike<unknown>, index: number): unknown {
  const i = Math.trunc(index) || 0;
  return this[i < 0 ? this.length + i : i];
}

function findLastIndex<T>(this: T[], test: (item: T, i: number, all: T[]) => unknown): number {
  for (let i = this.length - 1; i >= 0; i -= 1) if (test(this[i], i, this)) return i;
  return -1;
}

function findLast<T>(this: T[], test: (item: T, i: number, all: T[]) => unknown): T | undefined {
  return this[findLastIndex.call(this, test as never)];
}

function timeout(ms: number): AbortSignal {
  const stop = new AbortController();
  setTimeout(() => stop.abort(new DOMException("signal timed out", "TimeoutError")), ms);
  return stop.signal;
}

function throwIfAborted(this: AbortSignal): void {
  if (this.aborted) throw this.reason ?? new DOMException("Aborted", "AbortError");
}

function any(signals: Iterable<AbortSignal>): AbortSignal {
  const all = [...signals];
  const stop = new AbortController();
  const end = (from: AbortSignal) => {
    for (const signal of all) signal.removeEventListener("abort", heard);
    stop.abort(from.reason);
  };
  const heard = (event: Event) => end(event.target as AbortSignal);
  const over = all.find((signal) => signal.aborted);
  if (over) end(over);
  else for (const signal of all) signal.addEventListener("abort", heard);
  return stop.signal;
}

function clone(value: unknown, seen = new Map<object, unknown>()): unknown {
  if (typeof value === "function" || typeof value === "symbol")
    throw new DOMException("This could not be cloned.", "DataCloneError");
  if (typeof value !== "object" || value === null) return value;
  if (seen.has(value)) return seen.get(value);
  const keep = <T extends object>(copy: T): T => {
    seen.set(value, copy);
    return copy;
  };
  if (value instanceof Date) return keep(new Date(value));
  if (value instanceof RegExp) return keep(new RegExp(value.source, value.flags));
  if (value instanceof ArrayBuffer) return keep(value.slice(0));
  if (ArrayBuffer.isView(value) && "slice" in value)
    return keep((value as Uint8Array<ArrayBuffer>).slice());
  if (value instanceof Map) {
    const copy = keep(new Map());
    for (const [key, item] of value) copy.set(clone(key, seen), clone(item, seen));
    return copy;
  }
  if (value instanceof Set) {
    const copy = keep(new Set());
    for (const item of value) copy.add(clone(item, seen));
    return copy;
  }
  const copy = keep<Record<string, unknown>>(
    Array.isArray(value) ? (Array.from({ length: value.length }) as never) : {},
  );
  for (const [key, item] of Object.entries(value)) copy[key] = clone(item, seen);
  return copy;
}

export function fillOlderBrowser(browser: Browser): void {
  add(browser.Array.prototype, "at", at);
  add(browser.String.prototype, "at", at);
  add(browser.Array.prototype, "findLast", findLast);
  add(browser.Array.prototype, "findLastIndex", findLastIndex);
  add(browser.Object, "hasOwn", (value: object, name: PropertyKey) =>
    Object.prototype.hasOwnProperty.call(value, name),
  );
  add(browser.AbortSignal, "timeout", timeout);
  add(browser.AbortSignal, "any", any);
  add(browser.AbortSignal.prototype, "throwIfAborted", throwIfAborted);
  add(browser, "structuredClone", (value: unknown) => clone(value));
}

fillOlderBrowser(globalThis);
idsForHttp();
