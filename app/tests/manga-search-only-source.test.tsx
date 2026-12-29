import assert from "node:assert/strict";
import test from "node:test";
import { renderElement } from "./helpers/picker-dom.tsx";

const { pluginProvider } = await import("../src/lib/manga/plugins/runtime.ts");
const { BrowseEmpty } = await import("../src/views/manga/manga-browse/states.tsx");

const plugin = (format?: string) =>
  ({ id: `x-${format}`, name: "X", version: "1", source: "", hash: "h", enabled: true, format }) as never;

test("only the format without a list of its own is searched only", () => {
  assert.equal(pluginProvider(plugin("seanime")).searchOnly, true);
  assert.ok(!pluginProvider(plugin("aidoku")).searchOnly);
  assert.ok(!pluginProvider(plugin()).searchOnly);
});

test("such a source does not look broken: no fault is named and there is nothing to retry", async () => {
  const drawn = async (kind: "searchOnly" | "source") => {
    const { unmount } = await renderElement(<BrowseEmpty kind={kind} onRetry={() => {}} />);
    const root = document.getElementById("root")!;
    const found = { text: root.textContent ?? "", retry: root.querySelectorAll("button").length };
    await unmount();
    return found;
  };
  const only = await drawn("searchOnly");
  const broken = await drawn("source");
  assert.equal(broken.retry, 1);
  assert.equal(only.retry, 0);
  assert.notEqual(only.text, broken.text);
});
