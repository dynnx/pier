import "./_indexeddb-stub.ts";
import "./_localstorage-stub.ts";
import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { browseEBookRepo } from "../src/lib/ebook/extensions.ts";
import { fetchRepo } from "../src/lib/manga/plugins/repo.ts";
import { parseStreamRepoManifest } from "../src/lib/streams/plugins/manifest.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
const offer = (versions: unknown[], type?: string) => {
  const plugins = versions.map((version, i) => ({ id: `p${i}`, name: `P${i}`, entry: "p.js", version }));
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ name: "List", type, plugins }))) as typeof fetch;
};
const WRITTEN = ["1.2.0", 1.2, 3, "", null, undefined, true];
const READ = ["1.2.0", "1.2", "3", "0", "0", "0", "0"];

test("a manga extension's version may be written without quotes", async () => {
  offer(WRITTEN);
  const { plugins } = await fetchRepo("https://list.test/index.json");
  assert.deepEqual(plugins.map((p) => p.version), READ);
});

test("a book extension's version may be written without quotes", async () => {
  offer(WRITTEN, "ebook");
  const { plugins } = await browseEBookRepo("https://list.test/index.json");
  assert.deepEqual(plugins.map((p) => p.version), READ);
});

test("a stream extension's version may be written without quotes", () => {
  const plugins = WRITTEN.map((version, i) => ({ id: `p${i}`, name: `P${i}`, entry: "p.js", version }));
  const { entries } = parseStreamRepoManifest({ name: "List", type: "stream", plugins }, "https://list.test/index.json");
  assert.deepEqual(entries.map((e) => e.version), READ);
});
