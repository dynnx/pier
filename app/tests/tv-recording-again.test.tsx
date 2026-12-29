import assert from "node:assert/strict";
import test from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { DvrSession } from "../src/lib/dvr/types.ts";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.defineProperty(dom.window, "crypto", { value: globalThis.crypto });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  React,
});
const handlers = new Map<string, number>();
mockIPC((command, args) => {
  if (command === "plugin:event|listen") {
    const { event, handler } = args as { event: string; handler: number };
    handlers.set(event, handler);
    return handler;
  }
  return command.startsWith("dvr_") ? [] : undefined;
});
const { DvrProvider, useDvr } = await import("../src/lib/dvr/provider.tsx");

test("a planned recording that tries again leaves no failed one behind (BUG 361)", async () => {
  let shown: DvrSession[] = [];
  const Look = () => ((shown = useDvr().sessions), null);
  const root = createRoot(document.getElementById("root")!);
  await act(async () =>
    root.render(
      <DvrProvider>
        <Look />
      </DvrProvider>,
    ),
  );
  const say = (event: string, payload: Partial<DvrSession>) =>
    act(async () =>
      (
        window as never as { __TAURI_INTERNALS__: { runCallback(id: number, data: unknown): void } }
      ).__TAURI_INTERNALS__.runCallback(handlers.get(event)!, { payload }),
    );
  const states = () => shown.map(({ id, state }) => [id, state]);
  for (const id of ["one", "two"]) {
    await say("dvr://progress", { id, state: "recording", bytesWritten: 0 });
    assert.deepEqual(states(), [[id, "recording"]]);
    await say("dvr://error", { id, state: "error", bytesWritten: 0, again: true });
    assert.deepEqual(states(), []);
  }
  await say("dvr://error", { id: "three", state: "error", bytesWritten: 0, again: false });
  assert.deepEqual(states(), [["three", "error"]]);
  await act(async () => root.unmount());
});
