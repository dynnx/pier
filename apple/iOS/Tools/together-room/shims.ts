// What a browser has and JavaScriptCore on its own does not, as far as the room's code needs it.
// Bytes cross to Swift as strings with one character per byte.

type Native = {
  timer(id: number, ms: number): void;
  cancel(id: number): void;
  random(count: number): string;
  stretch(words: string, salt: string, rounds: number, bytes: number, done: (raw: string) => void): void;
  address(text: string): Record<string, string> | null;
  socketOpen(id: number, url: string, protocol: string): void;
  socketSend(id: number, bytes: string): void;
  socketClose(id: number): void;
  roomOpened(id: number): void;
  roomText(id: number, text: string): void;
  roomClosed(id: number, code: number): void;
  log(text: string): void;
};
declare global {
  var native: Native;
}

const g = globalThis as any;

const toChars = (bytes: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 4096)
    out += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return out;
};
const toBytes = (chars: string): Uint8Array => {
  const out = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i += 1) out[i] = chars.charCodeAt(i);
  return out;
};

g.TextEncoder ??= class {
  // Lone surrogates become U+FFFD, as in a browser.
  encode(text = ""): Uint8Array {
    const whole = text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
    return toBytes(unescape(encodeURIComponent(whole)));
  }
};
g.TextDecoder ??= class {
  decode(bytes: Uint8Array = new Uint8Array(0)): string {
    return decodeURIComponent(escape(toChars(bytes)));
  }
};

let lastId = 0;
const timers = new Map<number, { run: () => void; every: number | null }>();
const start = (run: () => void, ms: number, repeats: boolean): number => {
  const id = ++lastId;
  timers.set(id, { run, every: repeats ? ms : null });
  native.timer(id, Math.max(0, ms || 0));
  return id;
};
const stop = (id: number | null | undefined): void => {
  if (id != null && timers.delete(id)) native.cancel(id);
};
g.setTimeout = (run: () => void, ms: number) => start(run, ms, false);
g.setInterval = (run: () => void, ms: number) => start(run, ms, true);
g.clearTimeout = g.clearInterval = stop;
g.queueMicrotask ??= (run: () => void) => {
  Promise.resolve().then(run);
};
g.console ??= { error: (...all: unknown[]) => native.log(all.map(String).join(" ")) };

g.crypto = {
  getRandomValues(into: Uint8Array): Uint8Array {
    into.set(toBytes(native.random(into.length)));
    return into;
  },
  subtle: {
    importKey: async (_kind: string, words: Uint8Array) => words,
    deriveBits: (how: { salt: Uint8Array; iterations: number }, words: Uint8Array, bits: number) =>
      new Promise((done, fail) =>
        native.stretch(toChars(words), toChars(how.salt), how.iterations, bits / 8, (raw) =>
          raw.length === bits / 8 ? done(toBytes(raw).buffer) : fail(new Error("no key")),
        ),
      ),
  },
};

// Only for looking at an address: Foundation reads it, as it does when the app loads a picture.
g.URL = class {
  constructor(text: string) {
    const parts = native.address(text);
    if (!parts) throw new TypeError("Invalid URL");
    Object.assign(this, parts);
  }
};

const sockets = new Map<number, any>();
g.WebSocket = class {
  readyState = 0;
  binaryType = "arraybuffer";
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  private readonly id = ++lastId;
  constructor(url: string, protocol: string) {
    sockets.set(this.id, this);
    native.socketOpen(this.id, url, protocol);
  }
  send(bytes: Uint8Array) {
    native.socketSend(this.id, toChars(bytes));
  }
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    sockets.delete(this.id);
    native.socketClose(this.id);
  }
};

// Called from Swift.
g.PierNative = {
  fire(id: number) {
    const timer = timers.get(id);
    if (!timer) return;
    if (timer.every === null) timers.delete(id);
    else native.timer(id, timer.every);
    timer.run();
  },
  socketOpened(id: number) {
    const ws = sockets.get(id);
    if (!ws) return;
    ws.readyState = 1;
    ws.onopen?.({});
  },
  socketBytes(id: number, chars: string) {
    sockets.get(id)?.onmessage?.({ data: toBytes(chars).buffer });
  },
  socketClosed(id: number) {
    const ws = sockets.get(id);
    if (!ws) return;
    sockets.delete(id);
    ws.readyState = 3;
    ws.onclose?.({});
  },
};
