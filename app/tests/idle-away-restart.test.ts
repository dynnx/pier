import assert from "node:assert/strict";
import test, { mock } from "node:test";

const saved = new Map<string, string>();
const page = new EventTarget();
// Node only takes a capturing listener off when told so by name; the one of "before" stayed.
const { removeEventListener } = page;
page.removeEventListener = (type, listener, capture) =>
  removeEventListener.call(page, type, listener, { capture: capture === true });
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
    removeItem: (key: string) => void saved.delete(key),
  },
  window: page,
});
globalThis.fetch = (async () => Response.json({})) as typeof fetch;

// BUG 387: closed while the clock had set Away, the account stayed Away for good.
test("Away by the clock ends at the first touch after a restart, a chosen Away stays", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const { startIdleAway } = await import("@/lib/social/idle-away");
  const presence = await import("@/lib/social/presence");
  presence.setStatus("online");
  let stop = startIdleAway();
  mock.timers.tick(15 * 60 * 1000);
  assert.equal(presence.currentStatus(), "away");
  stop();

  // The next start: the account says Away.
  presence.receivePresenceStatus("away");
  stop = startIdleAway();
  page.dispatchEvent(new Event("pointerdown"));
  assert.equal(presence.currentStatus(), "online");
  stop();

  presence.setStatus("away");
  stop = startIdleAway();
  page.dispatchEvent(new Event("pointerdown"));
  assert.equal(presence.currentStatus(), "away");
  stop();
  mock.timers.reset();
});
