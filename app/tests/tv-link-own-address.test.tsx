import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";

const ONE = "Address of this computer: {address}";
const MORE = "Addresses of this computer: {address}";
const HELP = "If another Pier doesn't find this computer, choose Add by address there and type this.";

type Invoke = (command: string) => Promise<unknown>;

function load(path: string, given: Record<string, unknown>): Record<string, any> {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const exports: Record<string, any> = {};
  new Function("require", "exports", outputText)((name: string) => {
    assert.ok(name in given, `Unexpected import ${name}`);
    return given[name];
  }, exports);
  return exports;
}

/** The real port.ts and the real section; only the native side and what surrounds them is made up. */
async function page(t: { after: (fn: () => Promise<void>) => void }, invoke: Invoke) {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://fixture.invalid" });
  const names = ["window", "document", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"] as const;
  const before = names.map((name) => (globalThis as any)[name]);
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const asked: string[] = [];
  const port = load("lib/tv-link/port.ts", {
    "@tauri-apps/api/core": {
      isTauri: () => true,
      invoke: (command: string) => {
        asked.push(command);
        return invoke(command);
      },
    },
    "@tauri-apps/api/event": { listen: async () => () => {} },
    "@/lib/platform": { isMobileDevice: () => false },
    "@/lib/server/cast": {},
    "@/lib/server/info": { harborServer: () => null },
    "@/lib/server/phone-remote": {},
  });
  const nothing = () => () => {};
  const { IphoneSection } = load("views/settings/remotes-panel/iphone-section.tsx", {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@/lib/i18n": {
      useT: () => (key: string, vars?: { address?: string }) =>
        vars?.address ? `${key} = ${vars.address}` : key,
    },
    "@/lib/tv-link/devices": {
      linkDevices: ((none) => () => none)([]),
      linkEnabled: () => true,
      subscribeLinkDevices: nothing,
    },
    "@/lib/platform": { isWindowsDesktop: () => false },
    "@/lib/tv-link/port": port,
    "@/lib/server/phone-remote": {},
    "@/lib/tv-link/theme-host": { themeFollows: () => false, subscribeThemeFollows: nothing },
    "../kit": { ROW_DESC: "" },
    "../shared": {
      Section: ({ children }: { children: React.ReactNode }) =>
        React.createElement("section", null, children),
      ToggleRow: () => null,
    },
    "../ui": { SButton: "button" },
    "./server-iphone": { ServerAddress: () => null },
  });
  const root = createRoot(document.getElementById("root")!);
  t.after(async () => {
    await React.act(async () => root.unmount());
    names.forEach((name, i) => ((globalThis as any)[name] = before[i]));
    dom.window.close();
  });
  const settle = (act: () => void) =>
    React.act(async () => {
      act();
      await new Promise((done) => setImmediate(done));
    });
  let stop = () => {};
  return {
    asked,
    open: () => settle(() => root.render(React.createElement(IphoneSection))),
    close: () => settle(() => root.render(null)),
    start: () =>
      settle(() => {
        stop = port.startLink({ id: "me", port: 0, onPort: () => {}, route: async () => ({}) });
      }),
    stop: () => settle(() => stop()),
    text: () => document.body.textContent ?? "",
  };
}

const ready = (addresses?: unknown): Invoke => async (command) => {
  if (command === "phone_link_start") return { port: 51512, name: "Desk", addresses };
  if (command === "phone_link_addresses") {
    if (addresses === undefined) throw new Error("Command phone_link_addresses not found");
    return addresses;
  }
};

test("Settings show the address to type, with its port, while the link is on", async (t) => {
  const at = await page(t, ready(["192.168.1.20"]));
  await at.open();
  assert.ok(!at.text().includes(HELP), "off");
  await at.start();
  assert.ok(at.text().includes(`${ONE} = 192.168.1.20:51512`), at.text());
  assert.ok(at.text().includes(HELP));
  await at.stop();
  assert.ok(!at.text().includes("192.168.1.20"));
  assert.ok(!at.text().includes(HELP));
});

test("several addresses stand in one line", async (t) => {
  const at = await page(t, ready(["192.168.1.20", "10.0.0.5"]));
  await at.start();
  await at.open();
  assert.ok(at.text().includes(`${MORE} = 192.168.1.20:51512, 10.0.0.5:51512`), at.text());
  assert.ok(!at.text().includes(ONE));
});

for (const [name, addresses] of [
  ["no address", []],
  ["an older native part that sends none", undefined],
  ["something that is no list", "192.168.1.20"],
] as const)
  test(`${name}: neither line, and the page stays`, async (t) => {
    const at = await page(t, ready(addresses));
    await at.start();
    await at.open();
    assert.ok(at.text().includes("On the iPhone, open TV remote"), at.text());
    assert.ok(!at.text().includes(HELP));
    assert.ok(!at.text().includes("of this computer:"));
  });

test("a failed link shows no address", async (t) => {
  const at = await page(t, async (command) => {
    if (command === "phone_link_start") throw new Error("taken");
    return ["192.168.1.20"];
  });
  await at.start();
  await at.open();
  assert.ok(!at.text().includes("192.168.1.20"));
});

test("opening the page again reads the addresses again without restarting the link", async (t) => {
  let now = ["192.168.1.20"];
  const at = await page(t, (command) => ready(now)(command));
  await at.start();
  await at.open();
  await at.close();
  now = ["192.168.7.9"];
  await at.open();
  assert.ok(at.text().includes(`${ONE} = 192.168.7.9:51512`), at.text());
  assert.equal(at.asked.filter((command) => command === "phone_link_start").length, 1);
  assert.ok(!at.asked.includes("phone_link_stop"));
});
