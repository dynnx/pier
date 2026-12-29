import assert from "node:assert/strict";
import { test } from "node:test";
import "./_localstorage-stub.ts";

const sent: { c: string; tag?: string }[] = [];
const port = {
  onmessage: null as ((event: { data: string }) => void) | null,
  postMessage(text: string) {
    const message = JSON.parse(text);
    sent.push(message);
    if (message.c === "info")
      queueMicrotask(() => say({ t: "info", version: "1.0.0", code: 1, asset: "Pier-GoogleTV.apk", canInstall: true }));
  },
};
const say = (value: object) => port.onmessage?.({ data: JSON.stringify(value) });
(globalThis as any).window.HarborUpdate = port;

const release = (tag: string) => ({
  tag_name: tag,
  draft: false,
  prerelease: tag.includes("-beta."),
  body: "",
  html_url: "",
  assets: [{ name: "Pier-GoogleTV.apk", size: 10, digest: "sha256:aa", browser_download_url: "u" }],
});
globalThis.fetch = (async () =>
  new Response(JSON.stringify([release("v1.1.0"), release("v1.2.0-beta.1")]))) as typeof fetch;

const store = await import("@/lib/tv-update/store");
const installs = () => sent.filter((m) => m.c === "install").length;
const downloads = () => sent.filter((m) => m.c === "download").map((m) => m.tag);

test("a downloaded beta isn't installed once Public is chosen", async () => {
  store.setTvUpdateChannel("beta");
  await store.checkForTvUpdate(true);
  store.startTvUpdate();
  say({ t: "ready", canInstall: true });
  assert.equal(installs(), 1);
  // Declined on Android's own screen: the file stays on the TV.
  say({ t: "failed", reason: "aborted", message: "" });

  store.setTvUpdateChannel("public");
  await store.checkForTvUpdate(true);
  store.startTvUpdate();
  assert.equal(installs(), 1, "the beta on the TV is left alone");
  assert.deepEqual(downloads(), ["v1.2.0-beta.1", "v1.1.0"]);
  say({ t: "ready", canInstall: true });
  assert.equal(installs(), 2);
  say({ t: "failed", reason: "aborted", message: "" });
  store.startTvUpdate();
  assert.equal(downloads().length, 2, "the same file is used again");
  assert.equal(installs(), 3);
  say({ t: "failed", reason: "aborted", message: "" });
});

test("a change of channel during the download doesn't install what arrives", async () => {
  store.setTvUpdateChannel("beta");
  await store.checkForTvUpdate(true);
  store.startTvUpdate();
  store.setTvUpdateChannel("public");
  const before = installs();
  say({ t: "ready", canInstall: true });
  assert.equal(installs(), before);
  assert.equal(store.getTvUpdateState().install.kind, "none");
});
