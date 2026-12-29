import assert from "node:assert/strict";
import { test } from "node:test";
import "./helpers/picker-dom.tsx";

// Pier asks who used this device while it starts. In the browser version that list once could not be
// read, and then nothing but the loading screen ever came.
const { nuvioLibraries, NUVIO_LIBRARIES_KEY } = await import("../src/lib/music/first-library.ts");

test("a list of names that can't be read does not stop the start, and nothing is decided from it", () => {
  localStorage.setItem("harbor.together.nuvio-2", "1");
  localStorage.setItem("harbor.profiles.v1", JSON.stringify({ activeId: "a", profiles: [{ id: "a", name: "Ana", isPrimary: true }] }));
  const real = Object.keys;
  Object.keys = ((of: object) => {
    if (of === localStorage) throw new TypeError("'ownKeys' on proxy: trap returned duplicate entries");
    return real(of);
  }) as typeof Object.keys;
  try {
    assert.deepEqual(nuvioLibraries().places, {});
  } finally {
    Object.keys = real;
  }
  assert.equal(localStorage.getItem(NUVIO_LIBRARIES_KEY), null, "decided only once it can be read");
  assert.deepEqual(nuvioLibraries().places, { 2: { shared: true } }, "the next start decides it");
  assert.notEqual(localStorage.getItem(NUVIO_LIBRARIES_KEY), null);
});
