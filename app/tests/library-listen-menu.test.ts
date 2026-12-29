// Pier Server has no Music page: Library's "Listen" may not offer it (choosing it only led back to Home).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("on Pier Server Listen holds audiobooks only, and is gone without them", async () => {
  Object.assign(globalThis, { window: globalThis, __HARBOR_SERVER__: { version: "1.0.0" } });
  const { listenKinds } = await import("../src/views/library/studio/listen-kinds.ts");
  assert.deepEqual(listenKinds(true), ["audiobooks"]);
  assert.deepEqual(listenKinds(false), []);
});

test("the Library toolbar asks it for the button and for each entry", () => {
  const file = readFileSync(
    new URL("../src/views/library/studio/studio-titles.tsx", import.meta.url),
    "utf8",
  );
  assert.match(file, /listen\.length > 0 \? \[\{ id: "listen"/);
  assert.match(file, /listen\.includes\("music"\) && \(\s*<MenuItem\s*label=\{t\("Music"\)\}/);
});
