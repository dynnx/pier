// BUG 643: an ordinary start, or an update, never looks at the file for a restore.
import assert from "node:assert/strict";
import test from "node:test";
import "./_localstorage-stub.ts";
import { loadDurableStore } from "../src/lib/durable-store.ts";

test("with the app's own data still here the file is not read", async () => {
  const asked: string[] = [];
  (globalThis as any).__TAURI_INTERNALS__ = (window as any).__TAURI_INTERNALS__ = {
    invoke: async (name: string) => {
      asked.push(name);
      return name === "user_data_read" ? '{"harbor.watchlist.v1.alex":"[]"}' : null;
    },
  };
  localStorage.setItem("harbor.auth.alex", '{"authKey":"made-up"}');
  await loadDurableStore();
  assert.ok(asked.includes("user_data_read"));
  assert.ok(!asked.includes("google_backup_read"));
  assert.equal(localStorage.getItem("harbor.auth.alex"), '{"authKey":"made-up"}');
  assert.equal(localStorage.getItem("harbor.watchlist.v1.alex"), "[]");
});
