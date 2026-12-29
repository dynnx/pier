import "./_localstorage-stub.ts";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";

/* A file of its own: whether this is the beta is read once, before anything else of the app. */
Object.defineProperty(globalThis, "window", { configurable: true, value: { __PIER_BETA__: true } });

test("in Pier Beta its page opens and Settings search has it", async () => {
  const { inBeta, openable } = await import("../src/lib/whats-new/beta-only.tsx");
  assert.equal(openable("whats-new"), "whats-new");
  assert.deepEqual(inBeta([1]), [1]);
  assert.match(
    readFileSync(new URL("../src/views/settings/nav.tsx", import.meta.url), "utf8"),
    /inBeta<SettingsOption>\(\[\s*\{\s*label: "whatsNew\.title"/,
  );
});
