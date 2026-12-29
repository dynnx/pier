import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { JSDOM } from "jsdom";

// Plays the app's own side: `finalUrl` is where the request ended after redirects.
let finalUrl = "";
let asked = 0;
const dom = new JSDOM("", { url: "http://localhost/" });
Object.assign(dom.window, {
  __TAURI_INTERNALS__: {
    invoke: async (command: string) => {
      assert.equal(command, "harbor_fetch");
      asked += 1;
      return { status: 200, ok: true, body: "c2VjcmV0", contentType: "text/plain", headers: {}, url: finalUrl };
    },
  },
});
Object.assign(globalThis, { window: dom.window, localStorage: dom.window.localStorage, location: dom.window.location });

const { assertSafeUrl, runPluginGrpc, runPluginHttp } = await import("../src/lib/manga/plugins/host-http.ts");

beforeEach(() => {
  asked = 0;
});

const HOME = [
  "localhost.",
  "nas.local.",
  "NAS.LOCAL.",
  "x.localhost.",
  "router.internal.",
  "nas.local..",
  "192.168.1.50.",
  "3232235777",
  "0xC0A80101",
  "0xc0.0xa8.1.1",
  "0300.0250.1.1",
  "192.168.257",
  "10.1",
  "127.1",
  "LOCALHOST",
  "nas.lan",
  "nas.home.arpa.",
  "[::192.168.1.1]",
  "[::10.0.0.1]",
  "[::127.0.0.1]",
  "[::ffff:192.168.1.1]",
  "[::ffff:c0a8:101]",
  "[0:0:0:0:0:ffff:10.0.0.1]",
  "[::ffff:0:192.168.1.1]",
  "[2002:c0a8:101::]",
  "[2002:c0a8:0101::1]",
  "[2002:7f00:1::]",
  "[2002:a00:1:2:3:4:5:6]",
  "[64:ff9b::192.168.1.1]",
  "[64:ff9b::c0a8:101]",
  "[64:ff9b:1::c0a8:101]",
];
const PUBLIC = [
  "example.com.",
  "example.com",
  "local.example.com",
  "mylocal",
  "8.8.8.8",
  "192.169.1.1",
  "[2606:4700:4700::1111]",
  "[2001:4860:4860::8888]",
  "[2a00:1450:4001:82a::200e]",
  "[2606:4700::ffff:c0a8:101]",
  "[2606:4700::c0a8:101]",
  "[2606:4700:0:1:2:3:c0a8:101]",
  "[::ffff:8.8.8.8]",
  "[2002:808:808::1]",
];

for (const host of HOME)
  test(`${host} is a home address`, () => {
    assert.throws(() => assertSafeUrl(`http://${host}/`), /blocked private host/);
  });

test("ordinary public addresses keep working", () => {
  for (const host of PUBLIC) assert.equal(assertSafeUrl(`https://${host}/`), new URL(`https://${host}/`).href);
});

const ways = {
  text: () => runPluginHttp("https://site.example/a", {}),
  background: () => runPluginHttp("https://site.example/a", {}, { background: true }),
  "public only": () => runPluginHttp("https://site.example/a", {}, { publicOnly: true }),
  "public only, base64": () =>
    runPluginHttp("https://site.example/a", { responseType: "base64" }, { publicOnly: true }),
};

for (const [name, ask] of Object.entries(ways)) {
  test(`an answer from a home address after a redirect is refused (${name})`, async () => {
    for (const host of ["192.168.1.1", "nas.local.", "[::192.168.1.1]", "[2002:c0a8:101::]"]) {
      finalUrl = `http://${host}/`;
      await assert.rejects(ask(), /blocked private host after a redirect/, host);
    }
    assert.equal(asked, 4);
  });
  test(`an answer after a redirect to a public site arrives (${name})`, async () => {
    finalUrl = "https://cdn.example/b";
    const got = await ask();
    assert.equal(got.status, 200);
    assert.equal(got.url, finalUrl);
  });
}

test("a gRPC answer from a home address after a redirect is refused", async () => {
  finalUrl = "http://192.168.1.1/";
  await assert.rejects(runPluginGrpc("https://site.example/a", "", {}), /blocked private host after a redirect/);
});
