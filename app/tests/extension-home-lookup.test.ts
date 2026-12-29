import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

// Plays the app's own side, which refuses a name that leads home when it is asked to.
type Args = { url: string; headers: Record<string, string>; blockHomeNetwork?: boolean; allowLocalNetwork?: boolean };
const asked: Args[] = [];
let refuse = false;
let elsewhere = 0;
const dom = new JSDOM("", { url: "http://localhost/" });
Object.assign(dom.window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string, { args }: { args: Args }) => {
      if (command !== "harbor_fetch") {
        elsewhere += 1;
        throw new Error(`not expected: ${command}`);
      }
      asked.push(args);
      if (refuse) throw "send: connection closed";
      return { status: 200, ok: true, body: "", contentType: "text/plain", headers: {}, url: args.url };
    },
  },
});
Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage, location: dom.window.location });
globalThis.fetch = (async () => {
  elsewhere += 1;
  return new Response("");
}) as typeof fetch;

const { runPluginGrpc, runPluginHttp } = await import("../src/lib/manga/plugins/host-http.ts");
const { safeFetch, safeFetchLocal } = await import("../src/lib/safe-fetch.ts");

test("every extension request asks the app to look where names and redirects lead", async () => {
  const url = "https://site.example/a";
  // The last is a site the page itself may otherwise ask directly.
  await runPluginHttp(url, {});
  await runPluginHttp(url, {}, { background: true });
  await runPluginHttp(url, {}, { publicOnly: true });
  await runPluginHttp(url, { responseType: "base64" }, { publicOnly: true });
  await runPluginHttp("https://kitsu.io/a", {});
  await runPluginGrpc(url, "", {}).catch(() => undefined);
  assert.deepEqual(asked.map((a) => a.blockHomeNetwork), Array(6).fill(true));
  for (const a of asked)
    assert.deepEqual(Object.keys(a.headers).filter((name) => /x-harbor/i.test(name)), [], "the mark stays inside the app");
  assert.equal(elsewhere, 0);
});

test("a failed extension request isn't tried again by a way that doesn't look", async () => {
  refuse = true;
  await assert.rejects(runPluginHttp("https://site.example/a", {}));
  refuse = false;
  assert.equal(elsewhere, 0);
});

test("the user's own server at home keeps working", async () => {
  asked.length = 0;
  await safeFetchLocal("http://127.0.0.1:4567/api");
  await safeFetchLocal("http://[::127.0.0.1]:4567/api");
  await safeFetchLocal("http://localhost.:4567/api");
  await safeFetch("http://192.168.1.10:8096/Items");
  await safeFetch("http://nas.local.:8096/Items");
  assert.deepEqual(asked.map((a) => a.allowLocalNetwork), [true, true, true, false, false]);
  assert.ok(asked.every((a) => !a.blockHomeNetwork));
});
