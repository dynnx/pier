import assert from "node:assert/strict";
import { test } from "node:test";

// Pier Server's page: the real host and the real store, over a pretend server that keeps what
// each profile saves.
const items = new Map<string, string>();
const saved: Record<string, Record<string, unknown>> = {
  sam: { syncConfig: { token: "sam's" } },
  kim: { "w:fr": { chat: 1 } },
};
const calls = async (path: string, init: RequestInit) => {
  const { profile, changes = [] } = JSON.parse(String(init.body)) as {
    profile: string;
    changes?: Array<{ key: string; set?: object; value?: unknown }>;
  };
  await new Promise((done) => setTimeout(done, 5));
  const own = (saved[profile] ??= {});
  for (const change of changes)
    own[change.key] = change.set ? { ...(own[change.key] as object), ...change.set } : change.value;
  const text = JSON.stringify(own);
  const groups = path.endsWith("/load") ? [{ area: "local", group: "", text }] : [];
  return { ok: true, status: 200, json: async () => ({ rev: 1, groups }) };
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  },
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), {
    __HARBOR_SERVER__: { page: "p", version: "1" },
    fetch: calls,
  }),
});
Object.assign(globalThis, {
  document: { documentElement: {} },
  MutationObserver: class {
    observe() {}
  },
});

const open = (id: string) => {
  const profiles = [{ id: "sam", isPrimary: true }, { id: "kim" }];
  items.set("harbor.profiles.v1", JSON.stringify({ activeId: id, profiles }));
};
const choose = (id: string) => {
  open(id);
  window.dispatchEvent(new Event("harbor:active-profile-changed"));
};
open("sam");

const host = await import("@/lib/subling/host");
host.installSublingHost();
type Page = import("@/lib/subling/host").SublingWindow;
type Request = (kind: string, frame: Page, body: string) => Promise<string | undefined>;
const { request } = (window as unknown as { __sublingHost: { request: Request } }).__sublingHost;

/** A Subling page. `open` is the document it shows; loading again gives it another. */
function page() {
  const frame = { closed: false, document: {}, reloads: 0 } as unknown as Page & {
    reloads: number;
  };
  Object.assign(frame, { location: { reload: () => (frame.reloads += 1) } });
  return frame;
}
const set = (frame: Page, key: string, value: unknown) =>
  request(
    "page",
    frame,
    JSON.stringify({ op: "storage.set", items: { [key]: JSON.stringify(value) } }),
  );

test("a page of the last profile can't write into the next one's words", async () => {
  const frame = page();
  await set(frame, "w:fr", { bonjour: 1 });
  let told: string[] | null | undefined;
  const stop = host.watchSublingValues((keys) => (told = keys));

  choose("kim");
  assert.deepEqual(await host.sublingValues(["syncConfig", "w:fr"]), { "w:fr": { chat: 1 } });
  stop();
  assert.equal(frame.reloads, 1);
  assert.equal(told, null, "the account hears that another store is open");
  // Its document is still the old one until the page has loaded again.
  await assert.rejects(set(frame, "w:fr", { bonjour: 2 }));
  assert.deepEqual(await host.sublingValues(["w:fr"]), { "w:fr": { chat: 1 } });
  assert.deepEqual(saved.sam["w:fr"], { bonjour: 1 }, "saved before the switch");

  Object.assign(frame, { document: {} });
  await set(frame, "w:fr", { chat: 1, chien: 1 });
  assert.deepEqual(await host.sublingValues(["w:fr"]), { "w:fr": { chat: 1, chien: 1 } });
});

test("a value for the profile just chosen goes to that profile", async () => {
  choose("sam");
  await host.setSublingValues({ note: "for sam" });
  choose("kim");
  assert.deepEqual(await host.sublingValues(["note", "syncConfig"]), {});
  assert.equal(saved.sam.note, "for sam");
});
