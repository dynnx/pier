// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error Node test types are intentionally outside the browser-only tsconfig.
import test from "node:test";
import ts from "typescript";
// @ts-expect-error A plain script shared with the settings search check.
import { settingsSearchEntries } from "../scripts/settings-search-entries.mjs";
import { matchesSettingsSearch } from "../src/views/settings/search-match.ts";

const DIR = new URL("../src/views/settings/", import.meta.url);

/** Rows of something being made (one alert rule, one hover style, one theme), not settings of their own. */
const PARTS_OF_A_FORM = [
  "custom-hover-editor.tsx",
  "webhooks-panel/rule-builder.tsx",
  "theme-panel/theme-studio/inspector.tsx",
];
/** Only in Pier Beta, with an entry of its own there. */
const ONLY_IN_BETA = ["whats-new-section.tsx"];

function switches(): { file: string; label: string }[] {
  const found: { file: string; label: string }[] = [];
  for (const file of readdirSync(DIR, { recursive: true }) as string[]) {
    if (
      !file.endsWith(".tsx") ||
      [...PARTS_OF_A_FORM, ...ONLY_IN_BETA].includes(file.replaceAll("\\", "/"))
    )
      continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(new URL(file, DIR), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const visit = (node: ts.Node): void => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === "ToggleRow") {
        const label = node.attributes.properties
          .filter(ts.isJsxAttribute)
          .find((a) => a.name.getText() === "label")?.initializer;
        const text = label && ts.isJsxExpression(label) ? label.expression : undefined;
        if (text && ts.isCallExpression(text) && ts.isStringLiteral(text.arguments[0]))
          found.push({ file, label: text.arguments[0].text });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

test("typing the name of a switch in Settings search finds something", () => {
  const entries = settingsSearchEntries(readFileSync(new URL("nav.tsx", DIR), "utf8")) as {
    label: string;
    anchor?: string;
    keywords: string[];
  }[];
  const all = switches();
  assert.ok(all.length > 200, `only ${all.length} switches read`);
  const lost = all.filter(
    ({ label }) =>
      !entries.some((e) =>
        matchesSettingsSearch(
          label,
          e.anchor ? [e.label, e.anchor] : [e.label],
          (s) => s,
          e.keywords,
        ),
      ),
  );
  assert.deepEqual(
    lost.map((s) => `${s.file}: ${s.label}`),
    [],
  );
});
