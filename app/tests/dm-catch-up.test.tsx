import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { JSDOM } from "jsdom";
import { DmThread } from "@/components/dm/dm-thread";

// BUG 344: with more than 30 new messages in an open chat, the ones in between never showed.
const START = Date.parse("2026-12-01T10:00:00Z");
let count = 0;
let failOlder = false;
let failAll = false;
const message = (n: number) => ({
  id: `m${String(n).padStart(4, "0")}`,
  conversationId: "c",
  body: `word${n}.`,
  at: new Date(START + n * 60_000).toISOString(),
  mine: false,
  reactions: [],
  sender: { id: "f", handle: "friend", name: "Friend" },
});
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input instanceof Request ? input.url : input), "http://x");
  if (!url.pathname.endsWith("/messages")) return Response.json({});
  if (failAll) return Response.json({ error: "no_answer" }, { status: 503 });
  const cursor = url.searchParams.get("cursor");
  if (cursor && failOlder) return Response.json({ error: "slow_down" }, { status: 429 });
  const top = cursor ? Number(cursor) : count;
  const messages = [];
  for (let n = top; n > 0 && messages.length < 30; n--) messages.push(message(n));
  const next = top - 30;
  return Response.json({ messages, total: count, ...(next > 0 ? { nextCursor: `${next}` } : {}) });
}) as typeof fetch;

async function chat(
  work: (h: { look: () => Promise<void>; shown: () => number[] }) => Promise<void>,
) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  Object.defineProperty(dom.window.document, "hidden", { value: false });
  dom.window.HTMLElement.prototype.scrollTo = () => {};
  const { createRoot } = await import("react-dom/client");
  const settle = () =>
    React.act(async () => {
      for (let i = 0; i < 60; i++) await new Promise<void>((r) => setImmediate(r));
    });
  const root = createRoot(document.getElementById("root")!);
  await React.act(async () => {
    root.render(<DmThread conversationId="c" onBack={() => {}} onClose={() => {}} />);
  });
  await settle();
  try {
    await work({
      look: async () => {
        await React.act(async () => {
          window.dispatchEvent(new dom.window.Event("focus"));
        });
        await settle();
      },
      shown: () =>
        [
          ...new Set([...document.body.textContent!.matchAll(/word(\d+)\./g)].map((m) => +m[1])),
        ].sort((a, b) => a - b),
    });
  } finally {
    await React.act(() => root.unmount());
    dom.window.close();
  }
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

test("everything written while away shows, without a hole", async () => {
  count = 40;
  await chat(async ({ look, shown }) => {
    assert.deepEqual(shown(), range(11, 40));
    count = 135;
    await look();
    assert.deepEqual(shown(), range(11, 135));
  });
});

test("a hole that could not be read is read at the next look", async () => {
  count = 40;
  await chat(async ({ look, shown }) => {
    count = 135;
    failOlder = true;
    await look();
    assert.deepEqual(shown(), [...range(11, 40), ...range(106, 135)]);
    failOlder = false;
    count = 137;
    await look();
    assert.deepEqual(shown(), range(11, 137));
  });
});

// BUG 386: the error of the first try stayed in place of the messages.
test("a chat that could not be read shows once it can", async () => {
  count = 5;
  failAll = true;
  await chat(async ({ look, shown }) => {
    assert.deepEqual(shown(), []);
    failAll = false;
    await look();
    assert.deepEqual(shown(), range(1, 5));
  });
});
