import assert from "node:assert/strict";
import test from "node:test";
import { act, renderElement } from "./helpers/picker-dom.tsx";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import {
  SHARED_KEY,
  loadEffective,
  persistChanges,
  persistEffective,
} from "../src/lib/settings/profile-store.ts";
import { mergeValues } from "../src/lib/server/merge.ts";
import { ServerStorage, asLocalStorage } from "../src/lib/server/storage.ts";
import { useSettings } from "../src/lib/settings.tsx";

let here: ReturnType<typeof useSettings>;
function Page() {
  here = useSettings();
  return null;
}
const stored = () => loadEffective("default", true);
/** Another tab saves the whole settings it holds, with one of them changed. */
const elsewhere = (patch: Partial<typeof DEFAULT>) =>
  persistEffective({ ...stored(), ...patch }, "default", true);

test("a change saved in another tab outlives every later change here", async () => {
  const page = await renderElement(<Page />);
  try {
    await act(() => here.update({ uiScale: 1.1 }));
    elsewhere({ subtitlePreselect: !DEFAULT.subtitlePreselect, region: "NO" });
    await act(() => here.update({ harborCursorScale: 1.5 }));
    await act(() => here.update({ region: "SE" }));
    assert.equal(stored().subtitlePreselect, !DEFAULT.subtitlePreselect);
    assert.equal(stored().uiScale, 1.1);
    assert.equal(stored().harborCursorScale, 1.5);
    assert.equal(stored().region, "SE", "the last choice of the same setting wins");
  } finally {
    await page.unmount();
  }
});

test("switching profiles keeps what another tab saved for the one left behind", async () => {
  const page = await renderElement(<Page />);
  try {
    elsewhere({ subtitlePreselect: !DEFAULT.subtitlePreselect });
    await act(() => here.switchProfile("kid", false));
    await act(() => here.update({ uiScale: 1.2 }));
    assert.equal(stored().subtitlePreselect, !DEFAULT.subtitlePreselect);
    assert.equal(stored().uiScale, DEFAULT.uiScale);
    assert.equal(loadEffective("kid", false).uiScale, 1.2);
  } finally {
    await page.unmount();
  }
});

test("a change that could not be saved goes out whole with the next one", () => {
  localStorage.clear();
  persistEffective(DEFAULT, "default", true);
  const first = { ...DEFAULT, uiScale: 1.3 };
  const proto = Object.getPrototypeOf(localStorage);
  const setItem = proto.setItem;
  proto.setItem = () => {
    throw new DOMException("Full", "QuotaExceededError");
  };
  try {
    persistChanges(first, DEFAULT, "default", true);
  } finally {
    proto.setItem = setItem;
  }
  assert.equal(JSON.parse(localStorage.getItem(SHARED_KEY)!).uiScale, DEFAULT.uiScale);
  persistChanges({ ...first, harborCursorScale: 1.5 }, first, "default", true);
  assert.equal(stored().uiScale, 1.3);
  assert.equal(stored().harborCursorScale, 1.5);
});

test("a list and a group changed on both sides keep both changes, also on Pier Server (BUG 7)", (t) => {
  Object.assign(globalThis, { Storage: window.Storage });
  // Nothing answers here: the page would go on trying to send what it saved.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const plain = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  const memory = new Map<string, string>();
  const own = {
    get length() {
      return memory.size;
    },
    key: (at: number) => [...memory.keys()][at] ?? null,
    getItem: (name: string) => memory.get(name) ?? null,
    setItem: (name: string, value: string) => void memory.set(name, value),
    removeItem: (name: string) => void memory.delete(name),
    clear: () => memory.clear(),
  } as Storage;
  localStorage.clear();
  const first = { ...DEFAULT, trackBlockWords: ["x"], hotkeys: { mute: "m" } };
  const text = (patch: Partial<typeof DEFAULT>) => {
    persistEffective({ ...first, ...patch }, "default", true);
    return localStorage.getItem(SHARED_KEY)!;
  };
  const before = text({});
  const theirs = text({ trackBlockWords: ["x", "a"], hotkeys: { mute: "n" } });
  const server = new ServerStorage(own, "page");
  for (const [where, storage] of [
    ["server", asLocalStorage(server)],
    ["tabs", own],
  ] as const) {
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });
    try {
      if (where === "server") {
        server.fill(1, { [SHARED_KEY]: [1, before] });
        server.remote({ name: SHARED_KEY, rev: 2, value: theirs });
      } else storage.setItem(SHARED_KEY, theirs);
      const second = { ...first, uiScale: 1.2 };
      persistChanges(second, first, "default", true);
      const third = { ...second, trackBlockWords: ["x", "b"], hotkeys: { mute: "m", play: "p" } };
      persistChanges(third, second, "default", true);
      assert.deepEqual([...stored().trackBlockWords].sort(), ["a", "b", "x"], where);
      assert.deepEqual({ ...stored().hotkeys }, { mute: "n", play: "p" }, where);
      // Taken off here: only that one goes.
      persistChanges({ ...third, trackBlockWords: ["b"] }, third, "default", true);
      assert.deepEqual([...stored().trackBlockWords].sort(), ["a", "b"], where);
    } finally {
      Object.defineProperty(globalThis, "localStorage", plain);
    }
  }
});

test("numbers that mean something by their place are never joined", () => {
  assert.deepEqual(mergeValues([0, 0, 0], [0, 3, 0], [2, 0, 0]), [0, 3, 0]);
});
