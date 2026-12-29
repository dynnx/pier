import * as React from "react";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { act, renderElement } from "./helpers/picker-dom.tsx";

const { useSessionState } = await import("../src/lib/session-state.ts");
const { dayStamp } = await import("../src/lib/sports/hub-data.ts");
const hook = new URL("../src/views/sports/use-sports-day.ts", import.meta.url);
const useSportsDay = existsSync(hook) ? (await import(hook.href)).useSportsDay : undefined;

/** The lines of the Sports page that decide the day, so the page itself is tested. */
function daysOfThePage(): (active: boolean) => any {
  const file = readFileSync(new URL("../src/views/sports.tsx", import.meta.url), "utf8");
  const source = ts.createSourceFile("sports.tsx", file, ts.ScriptTarget.Latest, true, 4);
  const lines: string[] = [];
  const visit = (node: ts.Node) => {
    const text = node.getText(source);
    if (
      (ts.isVariableStatement(node) || ts.isExpressionStatement(node)) &&
      /^const \[today,|"sports\.day"|useSportsDay\(|^useEffect[^]*setToday\(/.test(text)
    )
      lines.push(text);
    else ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(lines.length > 0);
  const code = ts.transpileModule(lines.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(
    "useState",
    "useEffect",
    "useSessionState",
    "useSportsDay",
    "dayStamp",
    "active",
    `${code}\nreturn { today, day, setDay };`,
  ).bind(null, React.useState, React.useEffect, useSessionState, useSportsDay, dayStamp) as any;
}

test("the Schedule moves on at midnight, and a day picked by hand stays", async (t) => {
  t.mock.timers.enable({
    apis: ["Date", "setInterval", "setTimeout"],
    now: new Date(2026, 11, 21, 22, 0),
  });
  const useDays = daysOfThePage();
  let sports: any;
  let show = (_: boolean) => {};
  function Page() {
    const [active, set] = React.useState(true);
    show = set;
    sports = useDays(active);
    return null;
  }
  const later = (day: number) => {
    t.mock.timers.setTime(new Date(2026, 11, day, 8, 0).getTime());
  };
  const twoMinutes = () => act(() => t.mock.timers.tick(120_000));
  let page = await renderElement(<Page />);
  assert.equal(sports.day, "20261221");

  // Another page is open over midnight.
  await act(() => show(false));
  later(22);
  await act(() => show(true));
  await twoMinutes();
  assert.equal(sports.today, "20261222");
  assert.equal(sports.day, "20261222", "the Schedule still shows yesterday");

  await act(() => sports.setDay("20261225"));
  await page.unmount();
  later(23);
  page = await renderElement(<Page />);
  assert.equal(sports.day, "20261225");
  await act(() => sports.setDay("20261223"));
  await page.unmount();
  later(24);
  page = await renderElement(<Page />);
  assert.equal(sports.day, "20261224");
  await page.unmount();
});
