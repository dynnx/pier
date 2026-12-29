import assert from "node:assert/strict";
import test from "node:test";
import { mpvBridgeHarness } from "./helpers/mpv-bridge-harness.ts";

const film = "https://films.example/a.mkv";
const relay = "http://127.0.0.1:5000/s/one/a.mkv";
const headers = { Authorization: "Bearer made-up", "User-Agent": "Player" };
const guard = () => ({ url: relay, headers: {} });

test("mpv never gets a header that says who is asking", async () => {
  const h = mpvBridgeHarness();
  h.guardWith(guard);
  await h.bridge.load({ url: film, headers });
  await h.bridge.load({ url: film, headers, startAtSec: 90 });
  const asked = h.commands.filter((c) => c.command === "playback_guard");
  assert.deepEqual(asked[0]?.args, { url: film, headers });
  const start = h.commands.find((c) => c.command === "mpv_start")?.args.args as any;
  assert.equal(start.url, relay);
  assert.deepEqual(start.headers, {});
  const again = h.commands.find((c) => (c.args.cmd as any[])?.[0] === "loadfile");
  assert.equal((again?.args.cmd as any[] | undefined)?.[1], relay);
  const rest = h.commands.filter((c) => c.command !== "playback_guard");
  assert.ok(!JSON.stringify(rest).includes("made-up"));
});

test("the film's own address and headers stay known for other work", async () => {
  const h = mpvBridgeHarness();
  h.guardWith(guard);
  await h.bridge.load({ url: film, headers });
  assert.deepEqual(h.bridge.getLoadedMediaSource?.(), { url: film, headers });
});

test("a video without headers goes through the relay too, one at home as the relay says", async () => {
  for (const none of [undefined, {}]) {
    const h = mpvBridgeHarness();
    h.guardWith((args) => (args.url === film ? guard() : args));
    await h.bridge.load({ url: film, headers: none });
    const start = h.commands.find((c) => c.command === "mpv_start")?.args.args as any;
    assert.equal(start.url, relay);
    assert.deepEqual(h.bridge.getLoadedMediaSource?.()?.url, film);
    await h.bridge.load({ url: "http://192.168.1.5:8096/a.mkv", headers: none });
    const again = h.commands.find((c) => (c.args.cmd as any[])?.[0] === "loadfile");
    assert.equal((again?.args.cmd as any[] | undefined)?.[1], "http://192.168.1.5:8096/a.mkv");
  }
});

test("a saved file asks nothing", async () => {
  const h = mpvBridgeHarness();
  h.guardWith(() => assert.fail("nothing to ask"));
  await h.bridge.load({ url: "/films/a.mkv" });
});

test("a video picked while the last one was still being prepared is the only one opened", async () => {
  const h = mpvBridgeHarness();
  let open!: () => void;
  const wait = new Promise<void>((done) => (open = done));
  h.guardWith(async (args) => (args.url === film ? (await wait, guard()) : args));
  const first = h.bridge.load({ url: film, headers });
  await h.bridge.load({ url: "https://films.example/b.mkv" });
  open();
  await first;
  const opened = h.commands.filter((c) => c.command === "mpv_start");
  assert.deepEqual(
    opened.map((c) => (c.args.args as any).url),
    ["https://films.example/b.mkv"],
  );
});
