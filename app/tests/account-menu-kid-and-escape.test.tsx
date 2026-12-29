import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { act } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import * as backIntercept from "../src/lib/back-intercept.ts";

const dom = new JSDOM('<div id="root"></div>', { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

function load(file: string, dependencies: Record<string, any>) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    },
  );
  const exports: any = {};
  new Function("require", "exports", outputText)((name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const PARENT = "1234";

async function open(kid: boolean) {
  const switched: number[] = [];
  const asked: unknown[] = [];
  const none = () => {};
  const { useAccountMenu } = load("chrome/account-menu/use-account-menu.ts", {
    react: React,
    "@/lib/auth": { useAuth: () => ({ user: null }) },
    "@/lib/back-intercept": backIntercept,
    "@/lib/grown-up-pin": { asksToLeave: () => false },
    "@/lib/profiles": {
      useProfiles: () => ({
        profiles: [],
        activeProfile: { id: "one" },
        openPicker: (value: unknown) => asked.push(value),
        selectProfile: none,
      }),
      useActiveKid: () => (kid ? { parentPinHash: PARENT } : null),
    },
    "@/lib/nuvio/nuvio-profiles": {
      setActiveNuvioProfile: (index: number) => switched.push(index),
    },
    "@/lib/theme-auth": { currentAuthor: () => null, subscribeAuthor: () => none },
    "@/lib/social/presence": {
      currentStatus: () => "online",
      setStatus: none,
      subscribeStatus: () => none,
    },
    "@/lib/cloud/use-github-account": { useCloudState: () => ({ user: null }) },
    "@/lib/social/open-my-profile": { openMyProfile: async () => true },
    "@/lib/social/notification-open": { openNotificationCenter: none },
  });
  let prompt: any = null;
  const { NuvioKidLock } = load("chrome/account-menu/nuvio-kid-lock.tsx", {
    "react/jsx-runtime": jsxRuntime,
    "@/components/parental-pin-modal": {
      ParentalPinModal: (props: any) => {
        prompt = props;
        React.useEffect(
          () => () => {
            prompt = null;
          },
          [],
        );
        return null;
      },
    },
    "@/lib/pin-tries": {
      pinCheck: (hash: string) => async (pin: string) => pin === hash,
    },
  });
  let ctrl: any;
  function Menu() {
    ctrl = useAccountMenu();
    return (
      <div ref={ctrl.ref}>
        <button aria-haspopup="menu">me</button>
        {ctrl.menuOpen && <button id="inside">inside</button>}
        <NuvioKidLock ctrl={ctrl} />
      </div>
    );
  }
  const root = createRoot(document.getElementById("root")!);
  await act(async () => root.render(<Menu />));
  return {
    switched,
    asked,
    ctrl: () => ctrl,
    prompt: () => prompt,
    close: () => act(async () => root.unmount()),
  };
}

test("a kid's Nuvio profile gives way only after the parent PIN", async () => {
  const page = await open(true);
  try {
    act(() => page.ctrl().requestNuvioSwitch({ profile_index: 2, pin_enabled: false }));
    assert.ok(page.prompt(), "the PIN is asked for");
    assert.equal(await page.prompt().verify("0000"), false);
    assert.equal(await page.prompt().verify(PARENT), true);
    assert.deepEqual(page.switched, []);

    act(() => page.prompt().mode.onCancel());
    assert.equal(page.prompt(), null);
    assert.deepEqual(page.switched, []);

    act(() => page.ctrl().requestNuvioSwitch({ profile_index: 2, pin_enabled: false }));
    act(() => page.prompt().mode.onUnlock());
    assert.deepEqual(page.switched, [2]);
    assert.equal(page.prompt(), null);

    act(() => page.ctrl().requestNuvioSwitch({ profile_index: 3, pin_enabled: true }));
    act(() => page.prompt().mode.onUnlock());
    assert.deepEqual(page.switched, [2], "a profile with its own PIN is not simply opened");
    assert.deepEqual(page.asked, [{ kind: "unlock", profileId: "3", parent: true }]);
  } finally {
    await page.close();
  }
});

test("without a kid's lock the switch needs no parent PIN", async () => {
  const page = await open(false);
  try {
    act(() => page.ctrl().requestNuvioSwitch({ profile_index: 2, pin_enabled: false }));
    assert.equal(page.prompt(), null);
    assert.deepEqual(page.switched, [2]);
  } finally {
    await page.close();
  }
});

test("Back closes the open account menu and nothing else, then is free again", async () => {
  const page = await open(false);
  try {
    assert.equal(backIntercept.consumeBack(), false);
    act(() => page.ctrl().setMenuOpen(true));
    act(() => document.getElementById("inside")!.focus());
    act(() => assert.equal(backIntercept.consumeBack(), true));
    assert.equal(page.ctrl().menuOpen, false);
    assert.equal(document.activeElement?.textContent, "me");

    act(() => page.ctrl().toggleStatus());
    act(() => assert.equal(backIntercept.consumeBack(), true));
    assert.equal(page.ctrl().statusOpen, false);
    assert.equal(backIntercept.consumeBack(), false);
  } finally {
    await page.close();
  }
});
