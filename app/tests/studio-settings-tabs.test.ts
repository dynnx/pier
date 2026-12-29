// Both looks of Settings leave out the pages that can't work where Pier runs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import ts from "typescript";
import "./_localstorage-stub.ts";

const page = ((globalThis as any).window ??= {});
const info = await import("../src/lib/server/info.ts");
const { SECTION_TABS, tabsFor } = await import("../src/views/settings/tab-registry.ts");

const { outputText } = ts.transpileModule(
  readFileSync(
    new URL("../src/views/settings/studio/studio-settings-layout.tsx", import.meta.url),
    "utf8",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
);
const part = { exports: {} as any };
new Function("require", "module", "exports", `${outputText}\nexports.visibleTabs = visibleTabs;`)(
  (name: string) => (name === "@/lib/server/info" ? info : {}),
  part,
  part.exports,
);
const studio = (section: string): string[] =>
  part.exports
    .visibleTabs(section, { tabs: SECTION_TABS[section as keyof typeof SECTION_TABS] }, "stremio")
    .map((tab: { id: string }) => tab.id);
const classic = (section: string): string[] => tabsFor(section as never).map((tab) => tab.id);

afterEach(() => {
  delete page.__PIER_WEB__;
  delete page.__HARBOR_SERVER__;
});

test("Pier in a browser has no Home servers page in Studio either", () => {
  assert.ok(studio("streaming").includes("home-servers"));
  page.__PIER_WEB__ = { version: "1", base: "/" };
  for (const section of ["streaming", "player", "storage", "subtitles"])
    assert.deepEqual(studio(section), classic(section), section);
  assert.ok(!studio("streaming").includes("home-servers"));
});

test("Pier Server leaves out the same pages in both looks", () => {
  page.__HARBOR_SERVER__ = { can: {} };
  for (const section of ["streaming", "player", "storage"])
    assert.deepEqual(studio(section), classic(section), section);
});
