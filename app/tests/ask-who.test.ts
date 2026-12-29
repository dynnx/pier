import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  askWhoInterval,
  followAskWho,
  setAskWhoInterval,
  setStartAs,
  startAs,
} from "../src/lib/settings/ask-who";
import { PROFILES_KEY, SHARED_KEY } from "../src/lib/settings/profile-store";
import type { Settings } from "../src/lib/settings/types";

const held = new Map<string, string>();
globalThis.localStorage = {
  getItem: (key: string) => held.get(key) ?? null,
  setItem: (key: string, value: string) => void held.set(key, value),
  removeItem: (key: string) => void held.delete(key),
} as Storage;

let open: Partial<Settings>;
const settings = () => open as Settings;
const update = (patch: Partial<Settings>) => void (open = { ...open, ...patch });
const shared = () => JSON.parse(localStorage.getItem(SHARED_KEY) ?? "null");

beforeEach(() => {
  held.clear();
  open = { profilePromptInterval: "launch" };
});

test("an order from another device turns the question on or off, and keeps a timed one", () => {
  followAskWho(settings(), update, false);
  assert.equal(open.profilePromptInterval, "never");
  followAskWho(settings(), update, true);
  assert.equal(open.profilePromptInterval, "launch");
  open = { profilePromptInterval: "30m" };
  followAskWho(settings(), update, true);
  assert.equal(open.profilePromptInterval, "30m");
});

test("with settings of its own open, the shared ones that decide at launch change too", () => {
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ profiles: [{ id: "two", settingsLinked: false }], activeId: "two" }),
  );
  localStorage.setItem(SHARED_KEY, JSON.stringify({ kept: 1, _savedAt: 5 }));
  open = { profilePromptInterval: "15m" };
  assert.equal(askWhoInterval(settings()), "launch");
  setAskWhoInterval(update, "never");
  assert.equal(open.profilePromptInterval, "never");
  assert.equal(shared().kept, 1);
  assert.equal(shared().profilePromptInterval, "never");
});

test("Start as, chosen in a profile with settings of its own, counts at launch (BUG 496)", () => {
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ profiles: [{ id: "two", settingsLinked: false }], activeId: "two" }),
  );
  localStorage.setItem(SHARED_KEY, JSON.stringify({ kept: 1, defaultProfileId: "one" }));
  open = { defaultProfileId: "three" };
  assert.equal(startAs(settings(), false), "one");
  setStartAs(update, "two", false);
  assert.equal(startAs(settings(), false), "two");
  assert.equal(shared().defaultProfileId, "two");
  assert.equal(shared().kept, 1);
  setStartAs(update, "4", true);
  assert.equal(startAs(settings(), true), "4");
  assert.equal(shared().defaultProfileId, "two");
});

test("Start as is saved for Nuvio and for Stremio apart, and neither changes the other", () => {
  localStorage.setItem(
    PROFILES_KEY,
    JSON.stringify({ profiles: [{ id: "two", settingsLinked: false }], activeId: "two" }),
  );
  localStorage.setItem(SHARED_KEY, JSON.stringify({ kept: 1 }));
  setStartAs(update, "one", false);
  assert.equal(shared().defaultProfileId, "one");
  assert.equal("nuvioDefaultProfileId" in shared(), false);
  assert.equal(open.defaultProfileId, "one");
  setStartAs(update, "nuvio-3", true);
  assert.equal(shared().nuvioDefaultProfileId, "nuvio-3");
  assert.equal(shared().defaultProfileId, "one");
  assert.equal(open.nuvioDefaultProfileId, "nuvio-3");
  assert.equal(open.defaultProfileId, "one");
  assert.equal(startAs(settings(), false), "one");
  assert.equal(startAs(settings(), true), "nuvio-3");
});
