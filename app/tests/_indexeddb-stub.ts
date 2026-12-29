type Handler = (() => void) | null;

class FakeRequest<T> {
  result: T | undefined;
  error: unknown = null;
  onsuccess: Handler = null;
  onerror: Handler = null;

  succeed(result: T, tx?: FakeTransaction): void {
    this.result = result;
    if (tx) tx.open += 1;
    queueMicrotask(() => {
      this.onsuccess?.();
      if (tx) tx.settle(1);
    });
  }
}

class FakeObjectStore {
  data: Map<string, unknown>;
  keyPath: string | undefined;
  tx: FakeTransaction;

  constructor(tx: FakeTransaction, data: Map<string, unknown>, keyPath?: string) {
    this.tx = tx;
    this.data = data;
    this.keyPath = keyPath;
  }

  get(key: string): FakeRequest<unknown> {
    const req = new FakeRequest<unknown>();
    req.succeed(this.data.get(key), this.tx);
    return req;
  }

  getAll(): FakeRequest<unknown[]> {
    const req = new FakeRequest<unknown[]>();
    req.succeed([...this.data.values()], this.tx);
    return req;
  }

  getAllKeys(): FakeRequest<string[]> {
    const req = new FakeRequest<string[]>();
    req.succeed([...this.data.keys()], this.tx);
    return req;
  }

  put(value: unknown, given?: string): FakeRequest<string> {
    const key = this.keyPath ? (value as Record<string, string>)[this.keyPath] : given!;
    const req = new FakeRequest<string>();
    this.data.set(key, value);
    req.succeed(key, this.tx);
    return req;
  }

  delete(key: string): FakeRequest<undefined> {
    const req = new FakeRequest<undefined>();
    this.data.delete(key);
    req.succeed(undefined, this.tx);
    return req;
  }
}

class FakeTransaction {
  stores: Map<string, Map<string, unknown>>;
  keyPaths: Map<string, string>;
  onerror: Handler = null;
  onabort: Handler = null;
  oncomplete: Handler = null;
  /** Requests still to be answered: it is complete after the last one, as a real one is. */
  open = 0;

  constructor(stores: Map<string, Map<string, unknown>>, keyPaths: Map<string, string>) {
    this.stores = stores;
    this.keyPaths = keyPaths;
    queueMicrotask(() => this.settle(0));
  }

  settle(answered: number): void {
    this.open -= answered;
    if (!this.open) queueMicrotask(() => !this.open && this.oncomplete?.());
  }

  objectStore(name: string): FakeObjectStore {
    let store = this.stores.get(name);
    if (!store) {
      store = new Map();
      this.stores.set(name, store);
    }
    return new FakeObjectStore(this, store, this.keyPaths.get(name));
  }
}

class FakeDatabase {
  stores = new Map<string, Map<string, unknown>>();
  keyPaths = new Map<string, string>();
  close(): void {}
  objectStoreNames = { contains: (name: string) => this.stores.has(name) };

  createObjectStore(name: string, options?: { keyPath?: string }): void {
    if (options?.keyPath) this.keyPaths.set(name, options.keyPath);
    this.stores.set(name, new Map());
  }

  transaction(_storeNames: string | string[], _mode?: string): FakeTransaction {
    return new FakeTransaction(this.stores, this.keyPaths);
  }
}

class FakeOpenRequest {
  result: FakeDatabase | undefined;
  onupgradeneeded: Handler = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onblocked: Handler = null;
}

const databases = new Map<string, FakeDatabase>();

function open(name: string, _version?: number): FakeOpenRequest {
  const req = new FakeOpenRequest();
  queueMicrotask(() => {
    const isNew = !databases.has(name);
    if (isNew) databases.set(name, new FakeDatabase());
    req.result = databases.get(name);
    if (isNew) req.onupgradeneeded?.();
    req.onsuccess?.();
  });
  return req;
}

(globalThis as { indexedDB?: unknown }).indexedDB ??= { open };

export {};
