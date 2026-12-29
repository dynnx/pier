// BUG 638: Android's own backup brings back the web storage and the library, never secrets.json.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { loadDurableStore } from "../src/lib/durable-store.ts";
import { getAllSecrets, getSecret, loadSecrets, setSecret } from "../src/lib/secret-store.ts";
import { DEFAULT } from "../src/lib/settings/defaults.ts";
import { loadStoredSettings } from "../src/lib/settings/load.ts";

const STORED = {
  "harbor.profiles.v1": JSON.stringify({ profiles: [{ id: "alex", name: "Alex" }], activeId: "alex" }),
  "harbor.settings": JSON.stringify({ ...DEFAULT, uiLanguage: "de" }),
  "harbor.watchlist.v1.alex": '["tt0000001"]',
  "harbor.customlists.v1.alex": '[{"id":"l","name":"Films"}]',
};

test("a restore without the keys starts, keeps everything else and can sign in again", async () => {
  const wrote: Record<string, string> = {};
  (globalThis as any).__TAURI_INTERNALS__ = (window as any).__TAURI_INTERNALS__ = {
    invoke: async (name: string, given?: { content?: string }) => {
      if (given?.content !== undefined) wrote[name] = given.content;
      return name === "user_data_read" ? JSON.stringify(STORED) : null;
    },
  };
  for (const [key, value] of Object.entries(STORED)) localStorage.setItem(key, value);
  await loadSecrets();
  await loadDurableStore();
  assert.deepEqual(getAllSecrets(), {});
  assert.equal(getSecret("harbor.github.session.v1"), null, "signed out, so nothing is sent");
  assert.equal(wrote.secrets_write, undefined);
  for (const [key, value] of Object.entries(STORED)) assert.equal(localStorage.getItem(key), value);
  const settings = loadStoredSettings();
  assert.equal(settings.uiLanguage, "de");
  assert.ok(!settings.tmdbKey);
  setSecret("harbor.github.session.v1", "made-up");
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual(JSON.parse(wrote.secrets_write), { "harbor.github.session.v1": "made-up" });
});
