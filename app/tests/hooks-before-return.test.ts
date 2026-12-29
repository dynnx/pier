import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import ts from "typescript";

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

const isFn = (node: ts.Node): node is Fn =>
  ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);

function nameOf(fn: Fn): string {
  if (fn.name) return fn.name.text;
  let at: ts.Node = fn.parent;
  // memo(function …), forwardRef(…)
  while (ts.isCallExpression(at) || ts.isParenthesizedExpression(at)) at = at.parent;
  return ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) ? at.name.text : "";
}

/** Every hook that a component or hook calls after a way out of it: React counts them. */
export function lateHooks(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const late: string[] = [];
  const own = (node: ts.Node, visit: (node: ts.Node) => void) => {
    visit(node);
    ts.forEachChild(node, (child) => {
      if (!isFn(child)) own(child, visit);
    });
  };
  const look = (node: ts.Node) => {
    if (
      isFn(node) &&
      node.body &&
      ts.isBlock(node.body) &&
      /^(?:[A-Z]|use[A-Z])/.test(nameOf(node))
    ) {
      let left = false;
      for (const statement of node.body.statements) {
        if (isFn(statement)) continue;
        let leaves = false;
        own(statement, (part) => {
          if (ts.isReturnStatement(part)) leaves = true;
          if (!left || !ts.isCallExpression(part)) return;
          const called = part.expression.getText(source).split(".").at(-1)!;
          if (!/^use(?:[A-Z]|$)/.test(called)) return;
          const line = source.getLineAndCharacterOfPosition(part.getStart(source)).line + 1;
          late.push(`${file}:${line} ${called} in ${nameOf(node)}`);
        });
        left ||= leaves;
      }
    }
    ts.forEachChild(node, look);
  };
  look(source);
  return late;
}

test("a hook after an early return is found", () => {
  assert.equal(
    lateHooks("a.tsx", "function Page() { if (x) return null; const a = useThing(1); }").length,
    1,
  );
  assert.deepEqual(
    lateHooks("a.tsx", "function Page() { useEffect(() => { if (x) return; }); useThing(); }"),
    [],
  );
});

test("no page calls a hook after an early return", () => {
  const root = join(import.meta.dirname, "../src");
  const late = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("i18n/locales"))
    .flatMap((file) => {
      const text = readFileSync(join(root, file), "utf8");
      return /\buse[A-Z]/.test(text) ? lateHooks(file, text) : [];
    });
  assert.deepEqual(late, []);
});
