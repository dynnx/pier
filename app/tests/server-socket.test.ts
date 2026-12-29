import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("", { url: "http://harbor.home:8787/" });
Object.assign(globalThis, { window: dom.window, location: dom.window.location });

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  static answers = true;
  readyState = 1;
  sent: unknown[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(message: unknown) {
    this.sent.push(message);
    if (FakeSocket.answers && message === '{"t":"ping"}')
      this.onmessage?.({ data: '{"t":"pong"}' });
  }
  close() {}
}
Object.assign(globalThis, { WebSocket: FakeSocket });
(dom.window as unknown as { fetch: unknown }).fetch = async () => new Response('{"state":"in"}');
const { ServerSocket } = await import("../src/lib/server/socket.ts");
const settle = () => new Promise((done) => setImmediate(done));

test("after a sleep a dead line is replaced and the open call asked again, a living one stays", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const socket = new ServerSocket("p", "t");
  socket.connect();
  const [first] = FakeSocket.all;
  first.onopen?.();
  socket.wake();
  t.mock.timers.tick(20_000);
  await settle();
  assert.equal(FakeSocket.all.length, 1);

  FakeSocket.answers = false;
  const get = { headers: {}, body: new Uint8Array(), redirect: "follow" as const, signal: null };
  void socket.fetch({ ...get, url: "https://a.example/", method: "GET" });
  const post = assert.rejects(socket.fetch({ ...get, url: "https://a.example/", method: "POST" }));
  socket.wake();
  t.mock.timers.tick(5_000);
  await post;
  t.mock.timers.tick(1_000);
  await settle();
  assert.equal(FakeSocket.all.length, 2);
  FakeSocket.all[1].onopen?.();
  assert.equal(FakeSocket.all[1].sent.length, 1, "only the call that does no harm twice");
});
