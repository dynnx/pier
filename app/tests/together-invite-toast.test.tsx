import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { afterEach } from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";
import * as React from "react";
import * as jsx from "react/jsx-runtime";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as icons from "lucide-react";
import * as roomView from "../src/lib/together/room-view";

const realNow = Date.now;
const mounted: Array<() => void> = [];
afterEach(() => {
  while (mounted.length) mounted.pop()!();
  Date.now = realNow;
});

const film = { mediaId: "tt9", mediaType: "movie", mediaTitle: "Film" };

function setup() {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
  const ticks = new Map<number, () => void>();
  let now = 1_000_000;
  let nextId = 0;
  Date.now = () => now;
  Object.assign(dom.window, {
    setInterval: (fn: () => void) => (ticks.set(++nextId, fn), nextId),
    clearInterval: (id: number) => void ticks.delete(id),
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const opened: string[] = [];
  const openPicker = (meta: { id: string }) => void opened.push(meta.id);
  const together: any = {
    snapshot: { room: "ABC123", syncState: { mediaId: "tt9" } },
    incomingInvite: null,
    dismissInvite: () => {
      together.incomingInvite = null;
      render();
    },
  };
  const deps: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": jsx,
    "lucide-react": icons,
    "@/lib/profiles": { useActiveKid: () => together.kid ?? null },
    "@/lib/i18n": { useT: () => (s: string) => s },
    "@/lib/together/room-view": roomView,
    "@/lib/together/provider": { useTogether: () => ({ ...together }) },
    "@/lib/view": { useView: () => ({ openPicker }) },
  };
  const output = ts.transpileModule(
    readFileSync("src/components/together-invite-toast.tsx", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const module = { exports: {} as any };
  new Function("require", "module", "exports", output)(
    (name: string) => {
      assert.ok(name in deps, `unexpected dependency ${name}`);
      return deps[name];
    },
    module,
    module.exports,
  );
  const root = createRoot(dom.window.document.getElementById("root")!);
  const render = () => root.render(React.createElement(module.exports.TogetherInviteToast));
  const show = (patch: Record<string, unknown> = {}) => {
    Object.assign(together, patch);
    act(render);
  };
  show();
  mounted.push(() => act(() => root.unmount()));
  return {
    opened,
    show,
    /** The host sends it, again and again, with the time it was passed on. */
    invite: (invite = film) =>
      show({ incomingInvite: { from: "host", name: "Kim", invite, at: ++now } }),
    wait: (ms: number) => {
      now += ms;
      act(() => [...ticks.values()].forEach((fn) => fn()));
    },
    dismiss: () =>
      act(() =>
        dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click(),
      ),
    shown: () => dom.window.document.querySelector("button") !== null,
  };
}

test("an invite someone closed does not come back when the host sends it again", () => {
  const h = setup();
  h.invite();
  assert.ok(h.shown());
  h.dismiss();
  h.invite();
  assert.equal(h.shown(), false);
  h.wait(5000);
  assert.deepEqual(h.opened, []);
});

test("a film that was opened from an invite is not opened a second time", () => {
  const h = setup();
  h.invite();
  h.wait(5000);
  assert.deepEqual(h.opened, ["tt9"]);
  h.invite();
  h.wait(5000);
  assert.deepEqual(h.opened, ["tt9"]);
});

test("another title, or the same one started anew, is offered", () => {
  const h = setup();
  h.invite();
  h.dismiss();
  h.invite({ ...film, mediaId: "tt10" });
  assert.ok(h.shown());
  h.dismiss();
  h.show({ snapshot: { room: "ABC123", syncState: null } });
  h.invite();
  h.show({ snapshot: { room: "ABC123", syncState: { mediaId: "tt9" } } });
  h.wait(5000);
  assert.deepEqual(h.opened, ["tt9"]);
});

test("a child's profile is offered none, and none opens by itself there", () => {
  const h = setup();
  h.show({ kid: { age: 7 } });
  h.invite();
  assert.equal(h.shown(), false);
  h.wait(5000);
  assert.deepEqual(h.opened, []);
});
